/**
 * MCP endpoints mounted on the main Express app at /mcp.
 *
 *   POST   /mcp           Streamable HTTP, stateless. The current transport:
 *                         every request authenticates and gets a fresh server,
 *                         so nothing is held in memory between calls.
 *   GET    /mcp/sse       Legacy HTTP+SSE (deprecated by the MCP spec). Kept so
 *   POST   /mcp/messages  existing configurations keep working.
 *
 * Tools call /api/v1 over loopback with the caller's key (see apiClient.ts), so
 * scopes, plan gating and credit metering apply exactly as they do over REST.
 */
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { validateApiKey } from '../services/apiKeyService';
import { validateAccessToken } from '../services/oauth/tokens';
import { issuerUrl, mcpResourceUri } from '../routes/oauth';
import { ADVERTISED_SCOPES } from '@shared/oauthScopes';
import { getClientIp } from '../middleware/securityMiddleware';
import { createLoopbackApi, resolveLoopbackApiUrl } from './apiClient';
import { registerGenReadyTools } from './tools';
import { MCP_TOOL_EVENT, withToolTracking, type ToolCall } from './trackTools';
import { registerGenReadyPrompts } from './prompts';
import { serverInstructions } from './instructions';
import { MCP_SERVER_VERSION } from './version';
import { getClientIpKey } from '../utils/clientIpKey';
import { errorKind } from '../utils/logSafeError';
import { trackEvent, trackEventOnce } from '../services/analyticsService';
import { visitorOf } from '../services/visitor';

const mcpRouter = Router();
const LOOPBACK_API_URL = resolveLoopbackApiUrl();

// Legacy SSE sessions, with the key that opened each one.
const transports = new Map<string, { transport: SSEServerTransport; apiKey: string }>();

// In-process only; resets on restart. The server runs as a single instance.
const sseConnectionsPerKey = new Map<string, number>();
const MAX_SSE_CONNECTIONS_PER_KEY = 5;

function bearerKey(req: Request): string | null {
  const auth = req.headers.authorization;
  return auth?.startsWith('Bearer ') ? auth.slice(7) : null;
}

/** Legacy SSE only: some older clients could not send headers. */
function legacyApiKey(req: Request): string | null {
  const qk = req.query.apiKey;
  if (typeof qk === 'string' && qk.length > 0) return qk;
  return bearerKey(req);
}

// 60 requests/min per API key (per IP when no key is presented).
function perKeyLimiter(extractKey: (req: Request) => string | null) {
  return rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => extractKey(req) || getClientIpKey(req),
    handler: (_req, res) => {
      res.status(429).json({ error: { message: 'Too many requests. Limit: 60 per minute.' } });
    },
  });
}

const BOUND_CREDENTIAL_MESSAGE =
  'This credential is limited to one WordPress site and cannot use MCP.';

/**
 * The account of a presented credential, or null when it is not valid.
 * `domainId` is set for a one-site WordPress credential: those are for the
 * plugin's API calls only, because MCP tools can list and read every site in
 * the account.
 */
async function resolveCredential(
  credential: string,
  ip: string,
): Promise<{ userId: string; domainId: string | null } | null> {
  if (credential.startsWith('gr_live_')) {
    const key = await validateApiKey(credential, ip);
    return key && { userId: key.userId, domainId: key.domainId ?? null };
  }
  const checked = await validateAccessToken(credential, mcpResourceUri());
  return checked.ok
    ? { userId: checked.token.userId, domainId: checked.token.domainId ?? null }
    : null;
}

/** Stores the tool calls of one account. The tools never wait for it. */
function callRecorder(req: Request, userId: string): (call: ToolCall) => void {
  const { ipAddress, userAgent } = visitorOf(req);
  return (call) => {
    trackEvent({
      userId,
      eventType: MCP_TOOL_EVENT,
      eventData: { ...call },
      ipAddress,
      userAgent,
      signals: { viaMcp: true },
    }).catch((err: unknown) => {
      console.error('[MCP] Could not store a tool call:', errorKind(err));
    });
  };
}

/**
 * Keeps the first time that an agent of this account loads the tools. It tells
 * an account whose agent never sees the tools from one that never uses them.
 */
function recordToolList(req: Request, userId: string): void {
  const messages: unknown[] = Array.isArray(req.body) ? req.body : [req.body];
  const asksForTools = messages.some(
    (message) => (message as { method?: unknown } | null)?.method === 'tools/list',
  );
  if (!asksForTools) return;
  const { ipAddress, userAgent } = visitorOf(req);
  trackEventOnce({
    userId,
    eventType: 'mcp_tools_listed',
    ipAddress,
    userAgent,
    signals: { viaMcp: true },
  }).catch((err: unknown) => {
    console.error('[MCP] Could not store that the tools were loaded:', errorKind(err));
  });
}

function createMcpServer(apiKey: string, record: (call: ToolCall) => void): McpServer {
  const server = new McpServer(
    { name: 'genready', version: MCP_SERVER_VERSION },
    { instructions: serverInstructions() },
  );
  registerGenReadyTools(
    withToolTracking(server, record),
    createLoopbackApi(apiKey, LOOPBACK_API_URL),
  );
  registerGenReadyPrompts(server);
  return server;
}

function jsonRpcError(res: Response, status: number, code: number, message: string) {
  res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

/**
 * Tell an unauthorized client how to become authorized.
 *
 * Without this header a client has no way to discover that OAuth is even an
 * option here. RFC 9728 makes the pointer to the protected resource metadata
 * the entry point to the whole flow, and the MCP spec requires it.
 */
function challenge(res: Response): void {
  res.setHeader(
    'WWW-Authenticate',
    `Bearer resource_metadata="${issuerUrl()}/.well-known/oauth-protected-resource", ` +
      `scope="${ADVERTISED_SCOPES.join(' ')}"`,
  );
}

// ── Streamable HTTP (stateless) ────────────────────────────────────────────

// The SDK accepts JSON-RPC batches of any length, and the rate limiter counts
// HTTP requests, so one request could fan out into thousands of tool calls
// against the single app process. Current clients do not batch.
export const MAX_BATCH_MESSAGES = 5;

mcpRouter.post('/', perKeyLimiter(bearerKey), async (req: Request, res: Response) => {
  const apiKey = bearerKey(req);
  if (!apiKey) {
    challenge(res);
    jsonRpcError(
      res,
      401,
      -32001,
      'Authorization required. Send an API key as Authorization: Bearer <key>, or authorize this client over OAuth.',
    );
    return;
  }
  if (Array.isArray(req.body) && req.body.length > MAX_BATCH_MESSAGES) {
    jsonRpcError(
      res,
      400,
      -32600,
      `JSON-RPC batches are limited to ${MAX_BATCH_MESSAGES} messages per request.`,
    );
    return;
  }
  // An API key carries our prefix. Anything else is either an OAuth access
  // token this account authorized, or not a credential at all.
  const credential = await resolveCredential(apiKey, getClientIp(req));

  if (!credential) {
    challenge(res);
    jsonRpcError(res, 401, -32001, 'That credential is not valid for this server.');
    return;
  }
  if (credential.domainId) {
    jsonRpcError(res, 403, -32001, BOUND_CREDENTIAL_MESSAGE);
    return;
  }

  recordToolList(req, credential.userId);

  // The tools forward this same credential to /api/v1 over loopback, where
  // apiKeyAuth accepts either kind, so scopes and metering apply unchanged.
  const server = createMcpServer(apiKey, callRecorder(req, credential.userId));
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[MCP] Streamable HTTP request failed:', (err as Error)?.message);
    if (!res.headersSent) jsonRpcError(res, 500, -32603, 'Internal server error.');
  }
});

function methodNotAllowed(_req: Request, res: Response) {
  res.setHeader('Allow', 'POST');
  jsonRpcError(res, 405, -32000, 'Method not allowed. This endpoint is stateless: use POST.');
}
mcpRouter.get('/', methodNotAllowed);
mcpRouter.delete('/', methodNotAllowed);

// ── Legacy HTTP+SSE ────────────────────────────────────────────────────────

mcpRouter.get('/sse', async (req: Request, res: Response) => {
  const apiKey = legacyApiKey(req);
  if (!apiKey) {
    res
      .status(401)
      .json({ error: { message: 'API key required. Pass via Authorization: Bearer header.' } });
    return;
  }

  // A key in the query string ends up in access logs.
  if (req.query.apiKey) {
    console.warn(
      `[MCP] API key passed via query param from ${getClientIp(req)}. Prefer Authorization header to avoid key exposure in logs.`,
    );
  }

  const validated = await validateApiKey(apiKey, getClientIp(req));
  if (!validated) {
    res.status(401).json({ error: { message: 'Invalid or revoked API key.' } });
    return;
  }
  if (validated.domainId) {
    res.status(403).json({ error: { message: BOUND_CREDENTIAL_MESSAGE } });
    return;
  }

  const currentConnections = sseConnectionsPerKey.get(apiKey) ?? 0;
  if (currentConnections >= MAX_SSE_CONNECTIONS_PER_KEY) {
    res.status(429).json({
      error: {
        message: `Too many concurrent SSE connections for this API key. Limit: ${MAX_SSE_CONNECTIONS_PER_KEY}`,
      },
    });
    return;
  }
  sseConnectionsPerKey.set(apiKey, currentConnections + 1);

  const sessionKey: string = apiKey;
  const mcpServer = createMcpServer(sessionKey, callRecorder(req, validated.userId));
  const transport = new SSEServerTransport('/mcp/messages', res);
  transports.set(transport.sessionId, { transport, apiKey: sessionKey });

  let cleaned = false;
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    transports.delete(transport.sessionId);
    const count = sseConnectionsPerKey.get(sessionKey) ?? 1;
    if (count <= 1) {
      sseConnectionsPerKey.delete(sessionKey);
    } else {
      sseConnectionsPerKey.set(sessionKey, count - 1);
    }
  }
  transport.onclose = cleanup;
  res.on('close', cleanup);
  res.on('error', cleanup);
  req.on('close', cleanup);

  await mcpServer.connect(transport);
});

mcpRouter.post('/messages', perKeyLimiter(legacyApiKey), async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) {
    res.status(400).json({ error: { message: 'Missing sessionId query parameter.' } });
    return;
  }

  const entry = transports.get(sessionId);
  if (!entry) {
    res
      .status(404)
      .json({ error: { message: 'Session not found. The SSE connection may have been closed.' } });
    return;
  }

  // The caller must present the same API key that opened the SSE session.
  const callerKey = legacyApiKey(req);
  if (!callerKey || callerKey !== entry.apiKey) {
    res
      .status(401)
      .json({ error: { message: 'API key required and must match the SSE session.' } });
    return;
  }

  // express.json() already consumed the stream, so pass the parsed body.
  await entry.transport.handlePostMessage(req, res, req.body);
});

// Graceful shutdown: close all legacy SSE connections.
function shutdownMcp() {
  console.log(`[MCP] Shutting down ${transports.size} active connection(s)...`);
  transports.forEach(({ transport }, sessionId) => {
    try {
      void transport.close();
    } catch {
      // Ignore errors during shutdown
    }
    transports.delete(sessionId);
  });
  sseConnectionsPerKey.clear();
}

process.on('SIGTERM', shutdownMcp);
process.on('SIGINT', shutdownMcp);

export default mcpRouter;
