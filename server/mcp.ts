/**
 * MCP SSE transport mounted on the main Express app at /mcp.
 *
 * Endpoints:
 *   GET  /mcp/sse      — SSE connection
 *   POST /mcp/messages  — message submission (with ?sessionId=xxx)
 */
import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import { validateApiKey } from './services/apiKeyService';
import { getClientIp } from './middleware/securityMiddleware';

const mcpRouter = Router();

// Store active transports by session ID, along with their validated API key
const transports = new Map<string, { transport: SSEServerTransport; apiKey: string }>();

// Track active SSE connections per API key to prevent resource exhaustion
// NOTE: In-process only — resets on server restart. Move to Redis if running in cluster mode.
const sseConnectionsPerKey = new Map<string, number>();
const MAX_SSE_CONNECTIONS_PER_KEY = 5;

// UUID regex for validating report IDs
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Per-key rate limiter for POST /mcp/messages (60 req/min per API key)
const messagesRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const apiKey = extractApiKey(req);
    return apiKey || getClientIp(req);
  },
  handler: (_req, res) => {
    res.status(429).json({ error: { message: 'Too many requests. Limit: 60 per minute.' } });
  },
});

/**
 * Extract API key from request: query param or Authorization header.
 */
function extractApiKey(req: Request): string | null {
  // Query param: ?apiKey=gr_live_xxx
  const qk = req.query.apiKey;
  if (typeof qk === 'string' && qk.length > 0) return qk;

  // Authorization: Bearer gr_live_xxx
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);

  return null;
}

/**
 * Sanitize error messages before returning to MCP clients.
 * Strips internal details (stack traces, DB errors) and returns a safe message.
 */
function sanitizeError(err: unknown): string {
  if (!(err instanceof Error)) return 'An unexpected error occurred.';
  const msg = err.message;
  // Pass through known safe API error messages
  if (msg.startsWith('API error')) return msg;
  if (msg === 'Request timed out') return msg;
  if (msg.includes('not found')) return 'Report not found. Check the report ID and try again.';
  if (msg.includes('CREDITS_EXHAUSTED') || msg.includes('credit limit'))
    return 'API credit limit reached. Upgrade your plan for more credits.';
  // Generic fallback for anything else
  return 'Request failed. Please try again.';
}

/**
 * Validate that MCP_API_URL is safe (loopback/private) at startup.
 */
function validateMcpApiUrl(): string {
  const url = process.env.MCP_API_URL || 'http://localhost:5000/api/v1';
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname;
    const isLocal =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '0.0.0.0' ||
      hostname.startsWith('10.') ||
      hostname.startsWith('172.') ||
      hostname.startsWith('192.168.');
    if (!isLocal) {
      console.error(
        `[MCP] FATAL: MCP_API_URL points to non-private host: ${hostname}. This would forward API keys externally. Falling back to localhost.`,
      );
      return 'http://localhost:5000/api/v1';
    }
    return url;
  } catch {
    console.error(`[MCP] FATAL: Invalid MCP_API_URL: ${url}. Falling back to localhost.`);
    return 'http://localhost:5000/api/v1';
  }
}

const VALIDATED_MCP_API_URL = validateMcpApiUrl();

/**
 * Create an MCP server instance with GenReady tools.
 * Uses localhost to call the REST API (same process).
 */
function createMcpServerForConnection(apiKey: string): McpServer {
  const server = new McpServer({
    name: 'genready',
    version: '1.0.0',
  });

  const baseUrl = VALIDATED_MCP_API_URL;

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };

  async function apiRequest(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 10_000,
  ): Promise<any> {
    const url = `${baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let msg = `API error ${res.status}`;
        try {
          const j = JSON.parse(text);
          msg = j.error?.message || j.message || msg;
        } catch {}
        throw new Error(msg);
      }
      return await res.json();
    } catch (err: any) {
      if (err.name === 'AbortError') throw new Error('Request timed out');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Minimal formatter inline — matches our API v1 envelope: { data: { scores, recommendations, ... } }
  function verdictIcon(v: string | undefined): string {
    switch (v?.toLowerCase()) {
      case 'pass':
      case 'good':
      case 'optimal':
        return '✅';
      case 'warn':
      case 'warning':
        return '⚠️';
      case 'fail':
      case 'error':
      case 'critical':
        return '❌';
      default:
        return '•';
    }
  }

  function formatReport(apiResponse: any): string {
    const report = apiResponse?.data || apiResponse;
    let domain = 'unknown';
    try {
      domain = new URL(report.url || '').hostname;
    } catch {}

    const lines: string[] = [`## AI Readiness Report: ${domain}`, ''];
    const scores = report.scores || {};
    const details = scores.details || {};

    if (scores.overall !== undefined)
      lines.push(`**Overall Score: ${Math.round(scores.overall)}/100**`, '');

    if (scores.content !== undefined) {
      lines.push(`### Content: ${Math.round(scores.content)}/100`);
      for (const [key, detail] of Object.entries(details)) {
        if (
          [
            'entity_ratio',
            'fluff_penalty',
            'outbound_citations',
            'semantic_cohesion',
            'author_bonus',
            'heading_cleanliness',
            'table_list_density',
            'json_ld_schema',
            'metadata_freshness',
            'content_repetition',
            'originality',
            'tone_alignment',
          ].includes(key)
        ) {
          const d = detail as any;
          const displayName = d.name || key;
          const value =
            d.wordCount ??
            d.externalLinks ??
            d.authorName ??
            d.ttr ??
            d.dominantTone ??
            d.publishedDate ??
            '';
          lines.push(
            `- ${displayName}: ${value} (${d.score ?? ''}${d.score !== undefined ? '/10' : ''}) ${verdictIcon(d.verdict)}`,
          );
        }
      }
      lines.push('');
    }

    if (scores.crawlability !== undefined) {
      lines.push(`### Crawlability: ${Math.round(scores.crawlability)}/100`);
      for (const [key, detail] of Object.entries(details)) {
        if (
          [
            'https',
            'robots_txt',
            'waf_detection',
            'ttfb',
            'xml_sitemap',
            'ai_meta_directives',
            'html_size',
            'paywall',
            'llm_txt',
            'alt_text',
            'internal_links',
          ].includes(key)
        ) {
          const d = detail as any;
          const displayName = d.name || key;
          const value = d.ms
            ? `${d.ms}ms`
            : d.bytes
              ? `${Math.round(d.bytes / 1024)}KB`
              : d.blockedBots?.length
                ? `blocked: ${d.blockedBots.join(', ')}`
                : '';
          lines.push(`- ${displayName}: ${value} (${d.score ?? ''}) ${verdictIcon(d.verdict)}`);
        }
      }
      lines.push('');
    }

    const recs = report.recommendations;
    if (recs && Array.isArray(recs) && recs.length > 0) {
      lines.push('### Top Recommendations:');
      recs.slice(0, 10).forEach((r: any, i: number) => {
        lines.push(`${i + 1}. **${r.title || ''}**${r.description ? ` — ${r.description}` : ''}`);
      });
      lines.push('');
    }

    // Report which sections this API key's plan doesn't unlock — mirrors the
    // `locked` manifest returned by the REST API (server/routes/apiV1.ts),
    // itself derived from serializeReportForViewer. No unlock grants via API —
    // this is purely plan-based, so free keys always see this on real reports.
    if (Array.isArray(report.locked) && report.locked.length > 0) {
      lines.push(
        `_Locked on this API key's plan: ${report.locked.join(', ')}. Upgrade for full recommendations._`,
        '',
      );
    }

    if (lines.length <= 3) {
      lines.push('```json', JSON.stringify(report, null, 2).slice(0, 3000), '```');
    }
    return lines.join('\n');
  }

  // ── Tools ──────────────────────────────────────────────────────────────────

  server.tool(
    'analyze_website',
    "Analyze a website's readiness for AI search engines (ChatGPT, Perplexity, Google AI Overviews). Returns an AI readiness score with detailed breakdown and actionable recommendations.",
    {
      url: z.string().url().describe('The full URL to analyze (must be a valid HTTP/HTTPS URL)'),
      scope: z
        .enum(['full', 'content', 'crawlability'])
        .default('full')
        .describe('What to analyze'),
      wait: z.boolean().default(true).describe('Wait for analysis to complete'),
    },
    async ({ url, scope, wait }: { url: string; scope: string; wait: boolean }) => {
      try {
        const data = await apiRequest(
          'POST',
          '/analyze',
          { url, scope, options: { waitForCompletion: wait } },
          wait ? 130_000 : 10_000,
        );
        const inner = data?.data || data;
        if (inner?.status === 'completed' || inner?.scores) {
          return { content: [{ type: 'text' as const, text: formatReport(data) }] };
        }
        return {
          content: [
            {
              type: 'text' as const,
              text: `## Analysis Started\n\n**Report ID:** ${inner?.reportId || inner?.id || 'unknown'}\n**Scope:** ${inner?.scope || 'full'}\n**Status:** ${inner?.status || 'queued'}\n\nUse \`check_status\` to monitor progress.`,
            },
          ],
        };
      } catch (err: unknown) {
        return { content: [{ type: 'text' as const, text: sanitizeError(err) }], isError: true };
      }
    },
  );

  server.tool(
    'get_report',
    'Retrieve a previously generated AI readiness report by its ID.',
    { report_id: z.string().uuid().describe('The report UUID') },
    async ({ report_id }: { report_id: string }) => {
      try {
        const data = await apiRequest('GET', `/reports/${report_id}`);
        return { content: [{ type: 'text' as const, text: formatReport(data) }] };
      } catch (err: unknown) {
        return { content: [{ type: 'text' as const, text: sanitizeError(err) }], isError: true };
      }
    },
  );

  server.tool(
    'check_status',
    'Check the progress of a running analysis.',
    { report_id: z.string().uuid().describe('The report UUID to check') },
    async ({ report_id }: { report_id: string }) => {
      try {
        const data = await apiRequest('GET', `/reports/${report_id}/status`);
        const inner = data?.data || data;
        const status = inner.status || 'unknown';
        const progress = inner.progress ?? inner.percentComplete;
        let text = `## Analysis Status\n\n**Status:** ${status}`;
        if (progress !== undefined) text += `\n**Progress:** ${Math.round(progress)}%`;
        if (inner.reportId) text += `\n**Report ID:** ${inner.reportId}`;
        return { content: [{ type: 'text' as const, text }] };
      } catch (err: unknown) {
        return { content: [{ type: 'text' as const, text: sanitizeError(err) }], isError: true };
      }
    },
  );

  server.tool(
    'list_reports',
    'List your previously generated AI readiness reports. Returns summaries with report IDs, URLs, scores, and status.',
    {
      page: z.number().int().min(1).default(1).describe('Page number'),
      limit: z.number().int().min(1).max(100).default(20).describe('Results per page'),
      status: z
        .string()
        .optional()
        .describe('Filter by status: complete, processing, queued, failed'),
      url: z.string().optional().describe('Filter by URL (partial match)'),
    },
    async ({
      page,
      limit,
      status,
      url,
    }: {
      page: number;
      limit: number;
      status?: string;
      url?: string;
    }) => {
      try {
        const params = new URLSearchParams({ page: String(page), limit: String(limit) });
        if (status) params.set('status', status);
        if (url) params.set('url', url);
        const data = await apiRequest('GET', `/reports?${params.toString()}`);
        const inner = data?.data || data;
        const reports = inner.reports || [];
        const pagination = inner.pagination || {};

        if (reports.length === 0) {
          return { content: [{ type: 'text' as const, text: 'No reports found.' }] };
        }

        const lines: string[] = [
          `## Your Reports (page ${pagination.page || page} of ${pagination.totalPages || '?'})`,
          '',
        ];
        for (const r of reports) {
          const score =
            r.scores?.overall !== undefined ? ` — Score: ${Math.round(r.scores.overall)}/100` : '';
          const statusBadge = r.status === 'complete' ? '✅' : r.status === 'failed' ? '❌' : '⏳';
          lines.push(`- ${statusBadge} **${r.url || 'unknown'}**${score}`);
          lines.push(`  ID: \`${r.id}\` | ${r.createdAt || ''}`);
        }
        lines.push('', `Total: ${pagination.total || reports.length} reports`);
        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (err: unknown) {
        return { content: [{ type: 'text' as const, text: sanitizeError(err) }], isError: true };
      }
    },
  );

  server.tool(
    'get_usage',
    'Check your current plan usage — reports used, API credits remaining, and billing period.',
    {},
    async () => {
      try {
        const data = await apiRequest('GET', '/usage');
        const inner = data?.data || data;
        const lines: string[] = ['## Usage Summary', ''];
        lines.push(`**Plan:** ${inner.plan || 'unknown'}`);
        if (inner.billingPeriod) {
          lines.push(
            `**Billing Period:** ${inner.billingPeriod.start?.split('T')[0]} to ${inner.billingPeriod.end?.split('T')[0]}`,
          );
        }
        lines.push('');
        if (inner.reports) {
          const r = inner.reports;
          lines.push(`### Reports`);
          lines.push(`- Used: **${r.used}** / ${r.limit ?? '∞'}`);
          if (r.remaining !== null) lines.push(`- Remaining: **${r.remaining}**`);
        }
        if (inner.apiCredits) {
          const a = inner.apiCredits;
          lines.push('');
          lines.push(`### API Credits`);
          lines.push(`- Used: **${a.used}** / ${a.limit ?? '∞'}`);
          if (a.remaining !== null) lines.push(`- Remaining: **${a.remaining}**`);
        }
        return { content: [{ type: 'text' as const, text: lines.join('\n') }] };
      } catch (err: unknown) {
        return { content: [{ type: 'text' as const, text: sanitizeError(err) }], isError: true };
      }
    },
  );

  return server;
}

// GET /mcp/sse — establish SSE connection
mcpRouter.get('/sse', async (req: Request, res: Response) => {
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res
      .status(401)
      .json({ error: { message: 'API key required. Pass via Authorization: Bearer header.' } });
    return;
  }

  // Log warning if API key was passed via query param (gets captured in access logs)
  if (req.query.apiKey) {
    console.warn(
      `[MCP] API key passed via query param from ${getClientIp(req)}. Prefer Authorization header to avoid key exposure in logs.`,
    );
  }

  const ip = getClientIp(req);
  const validated = await validateApiKey(apiKey, ip);
  if (!validated) {
    res.status(401).json({ error: { message: 'Invalid or revoked API key.' } });
    return;
  }

  // Enforce per-key SSE connection limit
  const currentConnections = sseConnectionsPerKey.get(apiKey) ?? 0;
  if (currentConnections >= MAX_SSE_CONNECTIONS_PER_KEY) {
    res
      .status(429)
      .json({
        error: {
          message:
            'Too many concurrent SSE connections for this API key. Limit: ' +
            MAX_SSE_CONNECTIONS_PER_KEY,
        },
      });
    return;
  }

  // Increment connection count
  sseConnectionsPerKey.set(apiKey, currentConnections + 1);

  // apiKey is guaranteed non-null here (guarded above), but TS can't narrow inside closures
  const validatedApiKey: string = apiKey!;
  const mcpServer = createMcpServerForConnection(validatedApiKey);
  const transport = new SSEServerTransport('/mcp/messages', res);

  transports.set(transport.sessionId, { transport, apiKey: validatedApiKey });

  // Ensure we only decrement once per connection
  let cleaned = false;
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    transports.delete(transport.sessionId);
    const count = sseConnectionsPerKey.get(validatedApiKey) ?? 1;
    if (count <= 1) {
      sseConnectionsPerKey.delete(validatedApiKey);
    } else {
      sseConnectionsPerKey.set(validatedApiKey, count - 1);
    }
  }

  // Clean up on all close paths
  transport.onclose = cleanup;
  res.on('close', cleanup);
  res.on('error', cleanup);
  req.on('close', cleanup);

  await mcpServer.connect(transport);
});

// POST /mcp/messages — receive messages from client (rate-limited per API key)
mcpRouter.post('/messages', messagesRateLimiter, async (req: Request, res: Response) => {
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

  // Authenticate: the caller must present the same API key used to open the SSE session.
  const callerKey = extractApiKey(req);
  if (!callerKey || callerKey !== entry.apiKey) {
    res
      .status(401)
      .json({ error: { message: 'API key required and must match the SSE session.' } });
    return;
  }

  // Pass req.body as parsedBody since express.json() already consumed the raw stream
  // @ts-expect-error — SDK types resolve without parsedBody param under bundler moduleResolution, but runtime accepts it
  await entry.transport.handlePostMessage(req, res, req.body);
});

// Graceful shutdown — close all active SSE connections
function shutdownMcp() {
  console.log(`[MCP] Shutting down ${transports.size} active connection(s)...`);
  transports.forEach(({ transport }, sessionId) => {
    try {
      (transport as any).close?.();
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
