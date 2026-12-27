/**
 * Agent Readiness Analysis — detects emerging agent-facing web standards.
 * Bonus-only category: detections add up to +4 to the total score, never subtract.
 */
import { loadHtml } from '../utils/htmlDepth';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { readBoundedBody } from '../utils/boundedBody';
import { hostCache } from '../utils/hostCache';
import { detectMarkdownForAgents } from './agentChecks/markdownForAgents';
import { fetchRobotsTxt } from '../utils/crawlFetchers';
import { analyzeAiUsagePreferences, compactForStorage } from './siteChecks/aiUsagePreferences';
import { GENREADY_BOT_USER_AGENT } from '../utils/crawlerIdentity';
import { isPrivateIP } from '../utils/ipSafety';
import { isIP } from 'node:net';

const PROBE_TIMEOUT_MS = 3000;
// Agent cards and NLWeb answers are small JSON documents.
const PROBE_MAX_BYTES = 256 * 1024;
const USER_AGENT = GENREADY_BOT_USER_AGENT;

export interface AgentDetectorResult {
  status: 'detected' | 'not_detected' | 'unknown';
  message: string;
  details?: Record<string, unknown>;
}

export interface AgentReadinessReport {
  mcpServerCard: AgentDetectorResult;
  a2aAgentCard: AgentDetectorResult;
  webmcp: AgentDetectorResult;
  nlweb: AgentDetectorResult;
  markdownNegotiation: AgentDetectorResult;
  agentSkillsIndex: AgentDetectorResult;
  ucp: AgentDetectorResult;
  x402: AgentDetectorResult;
  /** Content-Signal lines in robots.txt. Informational: adds no bonus point. */
  aiUsagePreferences: AgentDetectorResult;
  detectedCount: number;
  bonusPoints: number;
  summary: string;
}

// ── Probe helper ──────────────────────────────────────────────────────────

type ProbeOutcome =
  | { kind: 'valid'; json: any }
  | { kind: 'invalid' } // reachable but not a valid manifest (incl. 404, HTML, bad JSON)
  | { kind: 'error' }; // network/timeout — cannot conclude

/**
 * Fetch a well-known JSON resource with host-level caching and strict
 * validation. HTTP 200 alone is never enough: HTML content-types are
 * rejected (SPA catch-all defense) and the parsed JSON must pass `validate`.
 */
async function probeWellKnownJson(
  base: URL,
  path: string,
  validate: (json: any) => boolean,
): Promise<ProbeOutcome> {
  const cacheKey = `wellknown:${path}`;
  const cached = hostCache.get(base.hostname, cacheKey);
  if (cached) {
    if (cached.status === 'error') return { kind: 'error' };
    if (cached.status === 'not_found' || !cached.content) return { kind: 'invalid' };
    try {
      const parsed = JSON.parse(cached.content);
      return validate(parsed) ? { kind: 'valid', json: parsed } : { kind: 'invalid' };
    } catch {
      return { kind: 'invalid' };
    }
  }

  try {
    const response = await fetchWithTimeout(
      `${base.protocol}//${base.host}${path}`,
      { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
      PROBE_TIMEOUT_MS,
    );
    if (!response.ok) {
      // Transient failures (rate-limit / server errors) are inconclusive: cache
      // as 'error' so the check reads 'unknown' and can be retried, rather than
      // burning a 'not_detected' for the whole host TTL (A1).
      if (response.status === 429 || response.status >= 500) {
        hostCache.set(base.hostname, cacheKey, null, 'error');
        return { kind: 'error' };
      }
      hostCache.set(base.hostname, cacheKey, null, 'not_found');
      return { kind: 'invalid' };
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('html')) {
      hostCache.set(base.hostname, cacheKey, null, 'not_found');
      return { kind: 'invalid' };
    }
    // Bounded in bytes and time; the copy goes into hostCache (security audit run-2).
    const read = await readBoundedBody(response, PROBE_MAX_BYTES, Date.now() + PROBE_TIMEOUT_MS);
    if (read.truncated) {
      hostCache.set(base.hostname, cacheKey, null, 'not_found');
      return { kind: 'invalid' };
    }
    const body = read.body;
    let parsed: any;
    try {
      parsed = JSON.parse(body);
    } catch {
      hostCache.set(base.hostname, cacheKey, null, 'not_found');
      return { kind: 'invalid' };
    }
    if (!validate(parsed)) {
      hostCache.set(base.hostname, cacheKey, null, 'not_found');
      return { kind: 'invalid' };
    }
    hostCache.set(base.hostname, cacheKey, body, 'success');
    return { kind: 'valid', json: parsed };
  } catch {
    hostCache.set(base.hostname, cacheKey, null, 'error');
    return { kind: 'error' };
  }
}

/** Try multiple paths in order; first valid wins. Distinguishes "all invalid" from "any error". */
async function probeFirstValid(
  base: URL,
  paths: string[],
  validate: (json: any, path: string) => boolean,
): Promise<{ outcome: ProbeOutcome; path?: string }> {
  let sawError = false;
  for (const path of paths) {
    const outcome = await probeWellKnownJson(base, path, (json) => validate(json, path));
    if (outcome.kind === 'valid') return { outcome, path };
    if (outcome.kind === 'error') sawError = true;
  }
  return { outcome: sawError ? { kind: 'error' } : { kind: 'invalid' } };
}

const isObject = (v: any): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// ── Detectors: well-known JSON manifests ─────────────────────────────────

/**
 * The address in the final MCP text (SEP-2127, docs/discovery.md): a catalog
 * with links to the cards. It comes after the older addresses of the card, so
 * only a site without a card there gets this request.
 */
const AI_CATALOG_PATH = '/.well-known/ai-catalog.json';
const MCP_PATHS = [
  '/.well-known/mcp/server-card.json',
  '/.well-known/mcp.json',
  '/.well-known/mcp',
  AI_CATALOG_PATH,
];
const MCP_CARD_TYPE = 'application/mcp-server-card+json';

function isValidMcpCard(j: any): boolean {
  return (
    isObject(j) &&
    typeof j.name === 'string' &&
    !!(
      j.transport ||
      j.endpoint ||
      j.url ||
      j.protocolVersion ||
      j.capabilities ||
      (Array.isArray(j.remotes) && j.remotes.length > 0)
    )
  );
}

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|lan|home\.arpa)$/;

/** An https address with a public host name, or a path on the site itself. */
function isPublicCardAddress(url: unknown, base: URL): boolean {
  if (typeof url !== 'string' || !/^(https:\/\/|\.{0,2}\/)/i.test(url)) return false;
  if (!URL.canParse(url, base)) return false;
  const { protocol, hostname } = new URL(url, base);
  if (protocol !== 'https:') return false;
  const host = hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) return !isPrivateIP(host);
  return host.includes('.') && !PRIVATE_NAME.test(host);
}

/** An entry has the card itself in `data`, or its address in `url`. We do not open the link. */
function isMcpCatalogEntry(entry: any, base: URL): boolean {
  if (!isObject(entry) || entry.type !== MCP_CARD_TYPE) return false;
  if (typeof entry.identifier !== 'string') return false;
  return isObject(entry.data)
    ? typeof entry.data.name === 'string'
    : isPublicCardAddress(entry.url, base);
}

function mcpCatalogEntries(j: any, base: URL): any[] {
  if (!isObject(j) || typeof j.specVersion !== 'string' || !Array.isArray(j.entries)) return [];
  return j.entries.filter((entry: any) => isMcpCatalogEntry(entry, base));
}

async function detectMcpServerCard(base: URL): Promise<AgentDetectorResult> {
  const { outcome, path } = await probeFirstValid(base, MCP_PATHS, (json, probed) =>
    probed === AI_CATALOG_PATH ? mcpCatalogEntries(json, base).length > 0 : isValidMcpCard(json),
  );
  if (outcome.kind === 'valid') {
    // Enrichment: RFC 8414 OAuth discovery — detail flag only, never standalone.
    const oauth = await probeWellKnownJson(
      base,
      '/.well-known/oauth-authorization-server',
      (j) => isObject(j) && typeof j.issuer === 'string',
    );
    const inCatalog = path === AI_CATALOG_PATH;
    return {
      status: 'detected',
      message: inCatalog
        ? `MCP server card listed in ${AI_CATALOG_PATH}, the address in the standard.`
        : `MCP server card found at ${path}. The standard now uses ${AI_CATALOG_PATH}.`,
      details: {
        path,
        name: inCatalog ? mcpCatalogEntries(outcome.json, base)[0].identifier : outcome.json.name,
        oauthDiscovery: oauth.kind === 'valid',
      },
    };
  }
  if (outcome.kind === 'error') {
    return { status: 'unknown', message: 'Could not check for an MCP server card.' };
  }
  return {
    status: 'not_detected',
    message: `No MCP server card found. If you run an MCP server, list its card in ${AI_CATALOG_PATH}, the address in the standard. We do not know of an AI assistant that looks for it on its own.`,
  };
}

const A2A_PATHS = ['/.well-known/agent-card.json', '/.well-known/agent.json'];

function isValidA2aCard(j: any): boolean {
  return (
    isObject(j) &&
    typeof j.name === 'string' &&
    (typeof j.url === 'string' || Array.isArray(j.skills) || !!j.capabilities)
  );
}

async function detectA2aAgentCard(base: URL): Promise<AgentDetectorResult> {
  const { outcome, path } = await probeFirstValid(base, A2A_PATHS, isValidA2aCard);
  if (outcome.kind === 'valid') {
    const cardText = JSON.stringify(outcome.json).toLowerCase();
    return {
      status: 'detected',
      message: `A2A agent card found at ${path}. Autonomous agents can discover and collaborate with this site's agent.`,
      details: { path, name: outcome.json.name, a2uiSupport: cardText.includes('a2ui') },
    };
  }
  if (outcome.kind === 'error') {
    return { status: 'unknown', message: 'Could not check for an A2A agent card.' };
  }
  return {
    status: 'not_detected',
    message:
      'No A2A agent card found. Publishing one at /.well-known/agent-card.json makes your agent discoverable to other agents.',
  };
}

/**
 * Version 0.2.0 of the draft moved the index. The older address comes first, so
 * only a site without an index there gets a second request.
 */
const AGENT_SKILLS_PATH = '/.well-known/agent-skills/index.json';
const SKILLS_PATHS = ['/.well-known/skills/index.json', AGENT_SKILLS_PATH];

function isValidSkillsIndex(j: any): boolean {
  return (
    isObject(j) &&
    Array.isArray(j.skills) &&
    j.skills.length > 0 &&
    typeof j.skills[0]?.name === 'string'
  );
}

async function detectAgentSkillsIndex(base: URL): Promise<AgentDetectorResult> {
  const { outcome, path } = await probeFirstValid(base, SKILLS_PATHS, isValidSkillsIndex);
  if (outcome.kind === 'valid') {
    return {
      status: 'detected',
      message: `Agent Skills index found with ${outcome.json.skills.length} skill(s). AI agents can load these to work with your site.`,
      details: { path, skillCount: outcome.json.skills.length },
    };
  }
  if (outcome.kind === 'error') {
    return { status: 'unknown', message: 'Could not check for an Agent Skills index.' };
  }
  return {
    status: 'not_detected',
    message: `No Agent Skills index found. The draft of the standard puts it at ${AGENT_SKILLS_PATH}.`,
  };
}

function isValidUcpManifest(j: any): boolean {
  return (
    isObject(j) && typeof j.version === 'string' && !!(j.services || j.capabilities || j.payment)
  );
}

async function detectUcp(base: URL): Promise<AgentDetectorResult> {
  const outcome = await probeWellKnownJson(base, '/.well-known/ucp', isValidUcpManifest);
  if (outcome.kind === 'valid') {
    return {
      status: 'detected',
      message:
        'UCP manifest found at /.well-known/ucp. AI shopping agents that support UCP can read it.',
      details: { version: outcome.json.version },
    };
  }
  if (outcome.kind === 'error') {
    return { status: 'unknown', message: 'Could not check for a UCP manifest.' };
  }
  return {
    status: 'not_detected',
    message:
      'No UCP manifest found. UCP is for shops: an open standard for buying through AI agents. Google uses it for AI Mode and Gemini. Without it, your products can still appear in AI answers.',
  };
}

function isValidX402Manifest(j: any): boolean {
  return (
    isObject(j) &&
    ('x402Version' in j ||
      'x402_version' in j ||
      (Array.isArray(j.resources) && j.resources.length > 0) ||
      Array.isArray(j.accepts))
  );
}

async function detectX402(base: URL): Promise<AgentDetectorResult> {
  const outcome = await probeWellKnownJson(base, '/.well-known/x402.json', isValidX402Manifest);
  if (outcome.kind === 'valid') {
    return {
      status: 'detected',
      message:
        'x402 manifest found at /.well-known/x402.json. AI agents can purchase your paid resources via HTTP micropayments.',
      details: {},
    };
  }
  if (outcome.kind === 'error') {
    return { status: 'unknown', message: 'Could not check for an x402 manifest.' };
  }
  return {
    status: 'not_detected',
    message:
      'No x402 manifest found. We look for /.well-known/x402.json. The x402 documentation does not name this file, so a site can use x402 without it.',
  };
}

// ── Detectors implemented in Task 3 (stubs for now) ──────────────────────

/**
 * Script types a browser actually executes. An empty or absent type is a
 * classic script; `module` is an ES module. Everything else — `text/plain`,
 * `text/template`, `text/x-example` and friends — is a data block the browser
 * never runs, which is how some documentation sites hold a highlighted code
 * sample. An API call inside one of those registers no tools, so crediting
 * the page with a webMCP integration for it states something untrue.
 */
const EXECUTABLE_SCRIPT_TYPES = new Set([
  '',
  'module',
  'text/javascript',
  'application/javascript',
  'text/ecmascript',
  'application/ecmascript',
  'text/babel',
  'text/jsx',
]);

/**
 * The names that the API had: `window.toolManager` in the draft since December
 * 2026, `document.modelContext` in the Chrome guide, and before that
 * `navigator.modelContext`. Sites also call their own objects toolManager, so
 * that name counts only on `window` and with a method of the draft.
 */
const WEBMCP_CALL =
  /\b(?:(?:navigator|document)\.modelContext\??\.|window\.toolManager\??\.(?:registerTool|waitForToolsUntil)\b)/;

function detectWebmcp(html: string): AgentDetectorResult {
  try {
    if (!html || html.trim().length === 0) {
      return { status: 'unknown', message: 'No HTML available to check for webMCP.' };
    }
    const $ = loadHtml(html);
    let scriptTypeMatch = false;
    let apiCallMatch = false;
    $('script').each((_, el) => {
      const type = ($(el).attr('type') || '').trim().toLowerCase();
      if (type.includes('webmcp')) scriptTypeMatch = true;
      if (!$(el).attr('src') && EXECUTABLE_SCRIPT_TYPES.has(type)) {
        const code = $(el).html() || '';
        if (WEBMCP_CALL.test(code)) apiCallMatch = true;
      }
    });
    if (scriptTypeMatch || apiCallMatch) {
      return {
        status: 'detected',
        message:
          'webMCP integration found in the page. An AI agent in a browser that supports WebMCP can call these tools.',
        details: { scriptTypeMatch, apiCallMatch },
      };
    }
    return {
      status: 'not_detected',
      message:
        'No webMCP tool declarations found in the scripts inside the page. WebMCP is an experiment in Chrome and Edge. The Chrome guide uses document.modelContext, and the newest draft uses window.toolManager.',
    };
  } catch {
    return { status: 'unknown', message: 'Could not check for webMCP integration.' };
  }
}

async function detectNlweb(base: URL): Promise<AgentDetectorResult> {
  const cacheKey = 'agent:nlweb-ask';
  const cached = hostCache.get(base.hostname, cacheKey);
  if (cached) {
    if (cached.status === 'error') {
      return { status: 'unknown', message: 'Could not check for an NLWeb endpoint.' };
    }
    if (cached.status === 'success') {
      return {
        status: 'detected',
        message: 'NLWeb /ask endpoint found. AI agents can query this site in natural language.',
        details: { endpoint: '/ask' },
      };
    }
    return {
      status: 'not_detected',
      message:
        'No NLWeb endpoint found. NLWeb gives your site a natural-language /ask interface for AI agents.',
    };
  }

  try {
    const response = await fetchWithTimeout(
      `${base.protocol}//${base.host}/ask`,
      {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query: 'what is this site about' }),
      },
      PROBE_TIMEOUT_MS,
    );
    const notDetected = (): AgentDetectorResult => {
      hostCache.set(base.hostname, cacheKey, null, 'not_found');
      return {
        status: 'not_detected',
        message:
          'No NLWeb endpoint found. NLWeb gives your site a natural-language /ask interface for AI agents.',
      };
    };
    if (!response.ok) return notDetected();
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('html')) return notDetected();
    const read = await readBoundedBody(response, PROBE_MAX_BYTES, Date.now() + PROBE_TIMEOUT_MS);
    if (read.truncated) return notDetected();
    const body = read.body;
    let parsed: any;
    try {
      parsed = JSON.parse(body);
    } catch {
      return notDetected();
    }
    // Strict shape validation: schema.org-typed results (spec FP rule for /ask)
    const hasSchemaType = body.includes('"@type"');
    const hasResultShape =
      Array.isArray(parsed?.results) || Array.isArray(parsed?.items) || !!parsed?.['@type'];
    if (hasSchemaType && hasResultShape) {
      hostCache.set(base.hostname, cacheKey, body, 'success');
      return {
        status: 'detected',
        message: 'NLWeb /ask endpoint found. AI agents can query this site in natural language.',
        details: { endpoint: '/ask' },
      };
    }
    return notDetected();
  } catch {
    hostCache.set(base.hostname, cacheKey, null, 'error');
    return { status: 'unknown', message: 'Could not check for an NLWeb endpoint.' };
  }
}

// ── AI usage preferences (Content Signals) ────────────────────────────────

const ROBOTS_UNREADABLE = 'Could not read robots.txt to check AI usage preferences.';

export async function detectAiUsagePreferences(base: URL): Promise<AgentDetectorResult> {
  try {
    const fetched = await fetchRobotsTxt(base.hostname, base.href);
    if (fetched.status === 'error') return { status: 'unknown', message: ROBOTS_UNREADABLE };
    const prefs = analyzeAiUsagePreferences(fetched.content ?? '');
    return {
      status: prefs.detected ? 'detected' : 'not_detected',
      message: prefs.detected
        ? 'robots.txt declares AI usage preferences (Content Signals).'
        : 'robots.txt does not declare AI usage preferences (Content Signals).',
      details: { ...compactForStorage(prefs) },
    };
  } catch {
    return { status: 'unknown', message: ROBOTS_UNREADABLE };
  }
}

/** The detectors that earn a bonus point. AI usage preferences is informational. */
const BONUS_KEYS = [
  'mcpServerCard',
  'a2aAgentCard',
  'webmcp',
  'nlweb',
  'markdownNegotiation',
  'agentSkillsIndex',
  'ucp',
  'x402',
] as const;

// ── Assembly ──────────────────────────────────────────────────────────────

const UNKNOWN_RESULT: AgentDetectorResult = {
  status: 'unknown',
  message: 'Check could not be completed.',
};

function buildReport(
  results: Omit<AgentReadinessReport, 'detectedCount' | 'bonusPoints' | 'summary'>,
): AgentReadinessReport {
  const detectedCount = BONUS_KEYS.filter((key) => results[key].status === 'detected').length;
  const bonusPoints = Math.min(4, detectedCount);
  const summary =
    detectedCount === 0
      ? 'No agent interfaces detected, like almost every site today. You lose no points without them.'
      : `${detectedCount} of 8 agent standards detected (+${bonusPoints} bonus applied to your total score).`;
  return { ...results, detectedCount, bonusPoints, summary };
}

/**
 * Run all agent-readiness detectors. Never throws — a catastrophic failure
 * returns a fully-populated report with all-unknown statuses.
 */
export async function analyzeAgentReadiness(
  rawUrl: string,
  html: string,
): Promise<AgentReadinessReport> {
  try {
    const base = new URL(rawUrl);
    const [
      mcpServerCard,
      a2aAgentCard,
      nlweb,
      markdownNegotiation,
      agentSkillsIndex,
      ucp,
      x402,
      aiUsagePreferences,
    ] = await Promise.all([
      detectMcpServerCard(base),
      detectA2aAgentCard(base),
      detectNlweb(base),
      detectMarkdownForAgents(base, html, { userAgent: USER_AGENT, timeoutMs: PROBE_TIMEOUT_MS }),
      detectAgentSkillsIndex(base),
      detectUcp(base),
      detectX402(base),
      detectAiUsagePreferences(base),
    ]);
    const webmcp = detectWebmcp(html);
    return buildReport({
      mcpServerCard,
      a2aAgentCard,
      webmcp,
      nlweb,
      markdownNegotiation,
      agentSkillsIndex,
      ucp,
      x402,
      aiUsagePreferences,
    });
  } catch (error) {
    console.error('Error in analyzeAgentReadiness:', error);
    return buildReport({
      mcpServerCard: UNKNOWN_RESULT,
      a2aAgentCard: UNKNOWN_RESULT,
      webmcp: UNKNOWN_RESULT,
      nlweb: UNKNOWN_RESULT,
      markdownNegotiation: UNKNOWN_RESULT,
      agentSkillsIndex: UNKNOWN_RESULT,
      ucp: UNKNOWN_RESULT,
      x402: UNKNOWN_RESULT,
      aiUsagePreferences: UNKNOWN_RESULT,
    });
  }
}
