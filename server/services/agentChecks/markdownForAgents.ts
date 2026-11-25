/**
 * Markdown for agents: does the page send a markdown version to an AI agent?
 * `evaluateMarkdownResponse` is pure (one response in, a verdict out).
 * Spec: docs/superpowers/specs/2026-10-04-markdown-for-agents-design.md (5.1)
 */
import {
  MD_ACCEPT_HEADER,
  MD_MAX_BODY_BYTES,
  MD_MIN_CHARS,
  MD_PREVIEW_CHARS,
  MD_PREVIEW_LINES,
  type MarkdownForAgentsDetails,
  type MarkdownReason,
  type MarkdownWarning,
} from '@shared/agentReadiness';
import { fetchWithTimeout, UnsafeRedirectError } from '../../utils/fetchWithTimeout';
import { hostCache } from '../../utils/hostCache';
import { detectLlmsTxtDiscovery } from '../siteChecks/llmsTxtDiscovery';
import { mdResultMessage } from '@shared/content/markdownForAgents';
import type { AgentDetectorResult } from '../agentReadinessAnalysis';
import { GENREADY_BOT_USER_AGENT } from '../../utils/crawlerIdentity';

export interface EvaluateInput {
  status: number;
  contentType: string | null;
  vary: string | null;
  body: string;
  htmlBytes: number | null;
  /** false for a .md link URL: a separate URL needs no Vary. */
  checkVary: boolean;
}

export interface Evaluation {
  pass: boolean;
  reason: MarkdownReason | null;
  warnings: MarkdownWarning[];
  markdownBytes: number | null;
  savingsPct: number | null;
  preview: string | null;
}

const HTML_START = /^<(!doctype|html|head|body)\b/i;

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

export function varyIncludesAccept(vary: string | null): boolean {
  if (!vary) return false;
  return vary
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .some((v) => v === 'accept' || v === '*');
}

function makePreview(body: string): string {
  return body.split('\n').slice(0, MD_PREVIEW_LINES).join('\n').slice(0, MD_PREVIEW_CHARS);
}

export function evaluateMarkdownResponse(input: EvaluateInput): Evaluation {
  const type = mediaType(input.contentType);
  const cleaned = input.body.replace(/^\ufeff/, '').trimStart();
  const isMarkdownTyped = type === 'text/markdown';
  const markdownBytes = isMarkdownTyped ? Buffer.byteLength(input.body) : null;
  const preview = isMarkdownTyped ? makePreview(cleaned) : null;

  const fail = (reason: MarkdownReason): Evaluation => ({
    pass: false,
    reason,
    warnings: [],
    markdownBytes,
    savingsPct: null,
    preview,
  });

  if (input.status < 200 || input.status > 299) return fail('http_error');
  if (type === 'text/html') return fail('html_returned');
  if (!isMarkdownTyped) return fail('wrong_content_type');
  if (HTML_START.test(cleaned)) return fail('html_labelled_markdown');
  if (cleaned.replace(/\s/g, '').length < MD_MIN_CHARS) return fail('empty_body');

  const savingsPct =
    input.htmlBytes && markdownBytes != null
      ? Math.round((1 - markdownBytes / input.htmlBytes) * 100)
      : null;
  const warnings: MarkdownWarning[] =
    input.checkVary && !varyIncludesAccept(input.vary) ? ['vary_missing'] : [];

  return { pass: true, reason: null, warnings, markdownBytes, savingsPct, preview };
}

interface Deps {
  userAgent: string;
  timeoutMs: number;
}

const DEFAULT_DEPS: Deps = {
  userAgent: GENREADY_BOT_USER_AGENT,
  timeoutMs: 3000,
};

interface Fetched {
  status: number;
  contentType: string | null;
  vary: string | null;
  link: string | null;
  markdownTokens: number | null;
  originalTokens: number | null;
  body: string;
  capped: boolean;
}

/** Read at most MD_MAX_BODY_BYTES. Streams when it can, so a huge body is never buffered. */
async function readCapped(
  response: Response,
  signal?: AbortSignal,
): Promise<{ text: string; capped: boolean }> {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    const bytes = Buffer.from(text);
    const capped = bytes.byteLength > MD_MAX_BODY_BYTES;
    return { text: capped ? bytes.subarray(0, MD_MAX_BODY_BYTES).toString('utf8') : text, capped };
  }
  // On abort, cancel the reader so a pending read settles and the socket is released.
  signal?.addEventListener('abort', () => void reader.cancel().catch(() => undefined), {
    once: true,
  });
  const chunks: Uint8Array[] = [];
  let total = 0;
  let capped = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
    if (total > MD_MAX_BODY_BYTES) {
      capped = true;
      await reader.cancel();
      break;
    }
  }
  const text = Buffer.concat(chunks).subarray(0, MD_MAX_BODY_BYTES).toString('utf8');
  return { text, capped };
}

function intHeader(headers: Headers, name: string): number | null {
  const n = Number.parseInt(headers.get(name) ?? '', 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * The deadline covers the whole request: fetchWithTimeout stops its timer once
 * headers arrive, so the body read gets whatever time is left.
 */
async function readWithinDeadline(
  response: Response,
  remainingMs: number,
  totalMs: number,
): Promise<{ text: string; capped: boolean }> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        controller.abort();
        reject(new Error(`Request timeout after ${totalMs}ms`));
      },
      Math.max(0, remainingMs),
    );
  });
  try {
    return await Promise.race([readCapped(response, controller.signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMarkdown(url: string, deps: Deps): Promise<Fetched> {
  const startedAt = Date.now();
  const response = await fetchWithTimeout(
    url,
    { headers: { 'User-Agent': deps.userAgent, Accept: MD_ACCEPT_HEADER } },
    deps.timeoutMs,
  );
  // Only a text/markdown body is ever inspected. For anything else the verdict
  // comes from the status and headers, so do not wait for a slow HTML body.
  let text = '';
  let capped = false;
  if (mediaType(response.headers.get('content-type')) === 'text/markdown') {
    ({ text, capped } = await readWithinDeadline(
      response,
      deps.timeoutMs - (Date.now() - startedAt),
      deps.timeoutMs,
    ));
  } else {
    try {
      await response.body?.cancel();
    } catch {
      // Releasing the socket is best effort.
    }
  }
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    vary: response.headers.get('vary'),
    link: response.headers.get('link'),
    markdownTokens: intHeader(response.headers, 'x-markdown-tokens'),
    originalTokens: intHeader(response.headers, 'x-original-tokens'),
    body: text,
    capped,
  };
}

function errorReason(err: unknown): MarkdownReason {
  if (err instanceof UnsafeRedirectError) return 'unsafe_redirect';
  if (err instanceof Error && /timeout/i.test(err.message)) return 'timeout';
  return 'fetch_error';
}

function emptyDetails(htmlBytes: number): MarkdownForAgentsDetails {
  return {
    source: null,
    reason: null,
    warnings: [],
    requestAccept: MD_ACCEPT_HEADER,
    status: null,
    contentType: null,
    vary: null,
    alternateUrl: null,
    htmlBytes,
    markdownBytes: null,
    markdownBytesCapped: false,
    savingsPct: null,
    markdownTokens: null,
    originalTokens: null,
    preview: null,
  };
}

/** The scanned site controls these strings, so bound what we store. */
const MAX_EVIDENCE_CHARS = 500;

function bound(value: string | null): string | null {
  return value == null ? null : value.slice(0, MAX_EVIDENCE_CHARS);
}

/** Evidence from the response that decided the result. */
function evidence(
  base: MarkdownForAgentsDetails,
  f: Fetched,
  e: Evaluation,
): MarkdownForAgentsDetails {
  return {
    ...base,
    status: f.status,
    contentType: bound(f.contentType),
    vary: bound(f.vary),
    markdownTokens: f.markdownTokens,
    originalTokens: f.originalTokens,
    markdownBytes: e.markdownBytes,
    markdownBytesCapped: f.capped,
    savingsPct: e.savingsPct,
    preview: e.preview,
    warnings: e.warnings,
  };
}

function result(
  status: AgentDetectorResult['status'],
  details: MarkdownForAgentsDetails,
): AgentDetectorResult {
  return { status, message: mdResultMessage(status, details), details: { ...details } };
}

function alternateUrlFor(pageUrl: URL, html: string, linkHeader: string | null): string | null {
  const found = detectLlmsTxtDiscovery({ html, linkHeader, baseUrl: pageUrl.toString() });
  const url = found.markdownAlternateUrl;
  if (!url) return null;
  const protocol = new URL(url).protocol;
  return protocol === 'http:' || protocol === 'https:' ? url : null;
}

async function runCheck(pageUrl: URL, html: string, deps: Deps): Promise<AgentDetectorResult> {
  const base = emptyDetails(Buffer.byteLength(html));

  let page: Fetched;
  try {
    page = await fetchMarkdown(pageUrl.toString(), deps);
  } catch (err) {
    return result('unknown', { ...base, reason: errorReason(err) });
  }

  const pageEval = evaluateMarkdownResponse({
    ...page,
    htmlBytes: base.htmlBytes,
    checkVary: true,
  });
  if (pageEval.pass) {
    return result('detected', { ...evidence(base, page, pageEval), source: 'negotiation' });
  }

  const negotiationReason = pageEval.reason as MarkdownReason;
  const alternateUrl = alternateUrlFor(pageUrl, html, page.link);
  if (!alternateUrl) {
    return result('not_detected', { ...evidence(base, page, pageEval), reason: negotiationReason });
  }

  const withLink = { ...base, alternateUrl: bound(alternateUrl) };
  let alt: Fetched;
  try {
    alt = await fetchMarkdown(alternateUrl, deps);
  } catch (err) {
    // The .md request never produced a response, so none of the page's
    // evidence belongs under GET {alternateUrl}.
    return result('not_detected', {
      ...withLink,
      status: null,
      contentType: null,
      vary: null,
      markdownBytes: null,
      savingsPct: null,
      preview: null,
      markdownTokens: null,
      originalTokens: null,
      warnings: [],
      reason: 'alternate_broken',
      negotiationReason,
      alternateReason: errorReason(err),
    });
  }

  const altEval = evaluateMarkdownResponse({ ...alt, htmlBytes: base.htmlBytes, checkVary: false });
  if (altEval.pass) {
    return result('detected', { ...evidence(withLink, alt, altEval), source: 'alternate' });
  }
  return result('not_detected', {
    ...evidence(withLink, alt, altEval),
    reason: 'alternate_broken',
    negotiationReason,
    alternateReason: altEval.reason as MarkdownReason,
  });
}

/**
 * Probe one page. Never throws. Negotiation can differ per route, so the
 * cache is per path, and it stores the whole result so a hit keeps the evidence.
 */
export async function detectMarkdownForAgents(
  pageUrl: URL,
  html: string,
  deps: Deps = DEFAULT_DEPS,
): Promise<AgentDetectorResult> {
  const cacheKey = `agent:md-for-agents:v2:${pageUrl.pathname}`;
  const cached = hostCache.get(pageUrl.hostname, cacheKey);
  if (cached?.content) {
    try {
      return JSON.parse(cached.content) as AgentDetectorResult;
    } catch {
      // A bad entry is a miss.
    }
  }
  const outcome = await runCheck(pageUrl, html, deps);
  // Only an answer is kept: a timeout would otherwise repeat for every scan until the cache expires.
  if (outcome.status !== 'unknown') {
    hostCache.set(pageUrl.hostname, cacheKey, JSON.stringify(outcome), 'success');
  }
  return outcome;
}
