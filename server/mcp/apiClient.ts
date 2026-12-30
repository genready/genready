/**
 * How MCP tools reach the REST API, and how its failures are explained to an
 * agent.
 *
 * Tools call /api/v1 over loopback with the caller's own key, so scopes, plan
 * gating, credit metering and usage logging are enforced in exactly one place.
 * `ApiRequest` is the seam: the hosted server passes a loopback fetcher, tests
 * pass a stub.
 */
import { API_SCOPES } from '@shared/apiScopes';
import { ownText } from '@shared/planSentences';
import { MCP_SERVER_VERSION } from './version';
import { loopbackHost } from '../utils/loopbackHost';
import { ownAddress } from '../utils/ownAddress';
import { pricingHint } from '../utils/pricingHint';

export type ApiRequest = (
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  timeoutMs?: number,
) => Promise<unknown>;

/** An error the REST API answered with. Its message was written by our API layer, so it is safe to show. */
export class McpApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'McpApiError';
  }
}

const DEFAULT_TIMEOUT_MS = 10_000;
/** Room for the longest reason of a refused scan, which ends with what the owner can do. */
const MAX_API_MESSAGE_LENGTH = 500;

const API_KEYS_URL = `${ownAddress()}/api-keys`;

/** Loopback names, 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12 and 192.168.0.0/16. */
export function isPrivateHost(hostname: string): boolean {
  if (['localhost', '::1', '[::1]', '0.0.0.0'].includes(hostname)) return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const [a, b, c, d] = match.slice(1).map(Number);
  if ([a, b, c, d].some((octet) => octet > 255)) return false;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** This server, on the port it listens on (server/index.ts). */
function ownLoopbackApiUrl(): string {
  return `http://${loopbackHost()}:${parseInt(process.env.PORT || '5000', 10)}/api/v1`;
}

/**
 * MCP_API_URL must stay on a loopback or private host: the caller's API key is
 * sent to it on every tool call.
 */
export function resolveLoopbackApiUrl(raw: string | undefined = process.env.MCP_API_URL): string {
  const url = raw || ownLoopbackApiUrl();
  try {
    const { hostname } = new URL(url);
    if (!isPrivateHost(hostname)) {
      console.error(
        `[MCP] FATAL: MCP_API_URL points to non-private host: ${hostname}. This would forward API keys externally. Falling back to this server.`,
      );
      return ownLoopbackApiUrl();
    }
    return url.replace(/\/+$/, '');
  } catch {
    console.error(`[MCP] FATAL: Invalid MCP_API_URL: ${url}. Falling back to this server.`);
    return ownLoopbackApiUrl();
  }
}

export function createLoopbackApi(apiKey: string, baseUrl: string): ApiRequest {
  return async (method, path, body, timeoutMs = DEFAULT_TIMEOUT_MS) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          // The usage log stores it: this is how we tell agents from direct API calls.
          'User-Agent': `genready-mcp/${MCP_SERVER_VERSION}`,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let message = `API error ${res.status}`;
        let code: string | undefined;
        try {
          const json = JSON.parse(text);
          message = json.error?.message || json.message || message;
          code = json.error?.code || json.code;
        } catch {
          // Non-JSON error body: keep the generic message rather than echoing it.
        }
        throw new McpApiError(res.status, message, code);
      }
      return await res.json();
    } catch (err) {
      if (err instanceof McpApiError) throw err;
      if ((err as Error)?.name === 'AbortError') throw new McpApiError(408, 'Request timed out');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
}

function scopeLabel(scope: string): string | undefined {
  return API_SCOPES.find((s) => s.id === scope)?.label;
}

const refused = (apiMessage: string) =>
  `This server refused the request: ${apiMessage} Do not retry.`;

/**
 * Turn any failure into a message an agent can act on: what went wrong,
 * whether retrying is safe, and when to stop. Unknown errors never leak their
 * text, which can carry internal hosts or driver messages.
 */
export function toolErrorMessage(err: unknown): string {
  if (!(err instanceof McpApiError)) {
    return 'GenReady request failed. Retry once; if it fails again, stop and tell the user.';
  }
  const apiMessage = err.message.slice(0, MAX_API_MESSAGE_LENGTH);

  switch (err.status) {
    case 400:
      return `Invalid request: ${apiMessage} Fix the arguments before retrying.`;
    case 401:
      return `GenReady rejected the API key (missing, invalid, expired or revoked). Do not retry with the same key; ask the user to check it at ${API_KEYS_URL}.`;
    case 402:
      // Also the answer for a tool or a limit of another plan, which has nothing to do with credits.
      if (err.code !== 'CREDITS_EXHAUSTED') return refused(apiMessage);
      return ownText(
        `API credit limit reached for this billing period. Do not retry. Reading existing reports and fix plans still works; to run new scans,${pricingHint('ask the user to upgrade at', ' or')} wait for the next period.`,
        refused(apiMessage),
      );
    case 403: {
      const scope = /required scope: ([\w:]+)/.exec(err.message)?.[1];
      if (scope) {
        const label = scopeLabel(scope);
        return `This API key is missing the ${scope} scope. Do not retry with this key. Ask the user to create a new API key at ${API_KEYS_URL}${label ? ` with "${label}" enabled` : ''}, then reconnect.`;
      }
      return `Access denied: ${apiMessage} Do not retry.`;
    }
    case 404:
      return `Not found: ${apiMessage} Check the ID; list_reports and list_domains return valid ones.`;
    case 408:
      return `The request timed out. Reads are safe to retry once. Do not re-run analyze_website blindly: the scan may already be running${ownText(' and each run uses a credit', '')}; find it with list_reports (filter by url).`;
    case 429:
      // A limit of the plan does not end after a minute.
      if (err.code && err.code !== 'RATE_LIMITED') return refused(apiMessage);
      return 'Rate limited by GenReady. Wait about a minute before retrying.';
    default:
      if (err.status >= 500) {
        return 'GenReady had a server error. Retry once after a short wait; if it fails again, stop and tell the user.';
      }
      return `GenReady returned ${err.status}: ${apiMessage}`;
  }
}
