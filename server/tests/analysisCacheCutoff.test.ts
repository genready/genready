import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import { cacheCutoff, shouldReuseCachedAnalysis } from '../workers/analysis/contentHashService';

const H = 3600 * 1000;

describe('analysis cache cutoff', () => {
  // A deploy restarts the server. Results from before it were computed by the
  // previous analysis code, so an unchanged page must be analysed again
  // instead of cloning a result the fixes never touched (allrecipes' 402
  // block page kept its score of 56 after #88).
  it('never reuses a report from before the server started', () => {
    const now = new Date('2026-10-04T16:00:00Z');
    const started = new Date('2026-10-04T15:00:00Z');
    expect(cacheCutoff(now, started, 24)).toEqual(started);
  });

  it('applies the TTL once the server has run longer than it', () => {
    const now = new Date('2026-10-06T16:00:00Z');
    const started = new Date('2026-10-04T15:00:00Z');
    expect(cacheCutoff(now, started, 24)).toEqual(new Date(now.getTime() - 24 * H));
  });
});

describe('which responses may reuse a cached analysis', () => {
  it('reuses only for a successful response', () => {
    expect(shouldReuseCachedAnalysis(200)).toBe(true);
    expect(shouldReuseCachedAnalysis(402)).toBe(false);
    expect(shouldReuseCachedAnalysis(403)).toBe(false);
    expect(shouldReuseCachedAnalysis(500)).toBe(false);
  });
});
