/**
 * Routes that legitimately hold a request open longer than the global request
 * timeout (REQUEST_LIMITS.REQUEST_TIMEOUT, 30s).
 *
 * Without an override the global timeout answers these with a 408 while the
 * handler is still waiting, so the caller loses the response - for
 * `POST /api/v1/analyze` with `waitForCompletion`, that includes the report ID
 * of a scan that keeps running and was started on their credit.
 */
import type { TimeoutOverride } from '../middleware/requestLimits';

/** How long `POST /api/v1/analyze` waits for a scan when `waitForCompletion` is true. */
export const ANALYZE_SYNC_WAIT_MS = 90_000;

// Headroom for the final report fetch and serialization after the wait ends.
const SYNC_WAIT_MARGIN_MS = 15_000;

/**
 * The prompt setup of the AI visibility tracking: at most 40 s for Search
 * Console, 2 LLM calls of 60 s and 10 s for the country list, plus headroom.
 */
export const AI_SETUP_MAX_MS = 200_000;
// The brief write fits in the same time: 1 page fetch of 10 s and 2 LLM calls of 60 s.

/**
 * The client report PDF: the data of up to 50 sites, then a headless render of
 * at most 40 s to load the page and 15 s to be ready, then page.pdf().
 */
export const CLIENT_REPORT_MAX_MS = 60_000;

export const REQUEST_TIMEOUT_OVERRIDES: readonly TimeoutOverride[] = [
  {
    method: 'POST',
    path: '/api/v1/analyze',
    timeoutMs: ANALYZE_SYNC_WAIT_MS + SYNC_WAIT_MARGIN_MS,
  },
  {
    method: 'POST',
    path: '/api/domains/:id/ai-visibility/setup',
    timeoutMs: AI_SETUP_MAX_MS,
  },
  {
    method: 'POST',
    path: '/api/domains/:id/ai-visibility/briefs',
    timeoutMs: AI_SETUP_MAX_MS,
  },
  {
    method: 'POST',
    path: '/api/v1/domains/:id/visibility/plans',
    timeoutMs: AI_SETUP_MAX_MS,
  },
  ...[
    // The data of the print page: the wait for a build slot plus the build.
    '/api/ee/print/client-report/:clientId',
    '/api/ee/clients/:clientId/report.pdf',
    '/api/ee/client/report.pdf',
    '/api/v1/clients/:id/report',
  ].map((path) => ({ method: 'GET', path, timeoutMs: CLIENT_REPORT_MAX_MS })),
];
