/**
 * extractorService.ts
 *
 * Node.js HTTP client for the trafilatura Python sidecar.
 * Simulates Camp A AI crawler extraction (GPTBot, ClaudeBot, PerplexityBot).
 *
 * Architecture:
 *   Primary:   trafilatura sidecar (Python, port 5001)
 *   Fallback:  Mozilla Readability (JS, silent emergency only)
 *
 * Circuit breaker: after 3 consecutive failures, switches to Readability
 * fallback mode for 60 seconds before retrying the Python service.
 */

const EXTRACTOR_URL = process.env.EXTRACTOR_URL || 'http://127.0.0.1:5001';
const EXTRACTOR_TIMEOUT_MS = parseInt(process.env.EXTRACTOR_TIMEOUT_MS || '15000', 10);

// ── Circuit breaker state ─────────────────────────────────────────────────
let consecutiveFailures = 0;
let circuitOpenUntil = 0;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_RESET_MS = 60_000;

function isCircuitOpen(): boolean {
  if (circuitOpenUntil > 0 && Date.now() < circuitOpenUntil) return true;
  if (circuitOpenUntil > 0 && Date.now() >= circuitOpenUntil) {
    // Half-open: allow one attempt
    circuitOpenUntil = 0;
  }
  return false;
}

function recordSuccess() {
  consecutiveFailures = 0;
  circuitOpenUntil = 0;
}

function recordFailure() {
  consecutiveFailures++;
  if (consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_RESET_MS;
    console.error(
      `[extractorService] Circuit breaker OPEN — trafilatura service down. ` +
        `Falling back to Readability for ${CIRCUIT_RESET_MS / 1000}s.`,
    );
  }
}

// ── Types ─────────────────────────────────────────────────────────────────

export interface ExtractionResult {
  text: string;
  html: string;
  title: string | null;
  author: string | null;
  publishedDate: string | null;
  lastUpdatedDate: string | null;
  wordCount: number;
  extractionMethod: 'trafilatura' | 'trafilatura-fallback' | 'readability-emergency';
  usedFallback: boolean;
}

// ── Health check ─────────────────────────────────────────────────────────

export async function checkExtractorHealth(): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${EXTRACTOR_URL}/health`, { signal: controller.signal });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

// ── Main extraction function ──────────────────────────────────────────────

/**
 * Give body-less HTML a body. Early-web pages (info.cern.ch, for one) are a
 * <TITLE> and bare markup with no <html> or <body> tag. Browsers add both, but
 * the extractor finds nothing and the scan failed as "No readable content"
 * on an 879-word article.
 */
export function withDocumentShell(html: string): string {
  return /<body[\s>]/i.test(html) ? html : `<html><body>${html}</body></html>`;
}

export async function extractContent(
  html: string,
  url: string,
): Promise<{ success: true; result: ExtractionResult } | { success: false; error: string }> {
  if (!html || !html.trim()) {
    return { success: false, error: 'Empty HTML provided' };
  }

  // Skip sidecar if circuit breaker is open
  if (isCircuitOpen()) {
    return { success: false, error: 'Circuit breaker open — using fallback' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EXTRACTOR_TIMEOUT_MS);

  try {
    const res = await fetch(`${EXTRACTOR_URL}/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: withDocumentShell(html), url }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Extractor returned ${res.status}: ${body.slice(0, 200)}`);
    }

    const data = await res.json();
    recordSuccess();

    return {
      success: true,
      result: {
        text: data.text || '',
        html: data.html || '',
        title: data.title || null,
        author: data.author || null,
        publishedDate: data.publishedDate || null,
        lastUpdatedDate: data.lastUpdatedDate || null,
        wordCount: data.wordCount || 0,
        extractionMethod: data.extractionMethod || 'trafilatura',
        usedFallback: false,
      },
    };
  } catch (err: any) {
    clearTimeout(timeout);
    recordFailure();
    console.error(
      `[extractorService] Trafilatura call failed (failures: ${consecutiveFailures}):`,
      err?.message?.slice(0, 150),
    );
    return { success: false, error: err?.message || 'Unknown error' };
  }
}

export function getExtractorStatus() {
  return {
    circuitOpen: isCircuitOpen(),
    consecutiveFailures,
    circuitOpenUntil: circuitOpenUntil > 0 ? new Date(circuitOpenUntil).toISOString() : null,
  };
}
