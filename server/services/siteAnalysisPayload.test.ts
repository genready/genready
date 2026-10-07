import { describe, it, expect } from 'vitest';
import { runSummary, runForCurationPage, pageScores } from './siteAnalysisPayload';

const urls = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://x.test/${i}` }));
const run = (over: Record<string, unknown> = {}) => ({
  id: 'sa-1',
  status: 'analyzing',
  totalPages: 37,
  sections: [{ signature: 's1' }],
  discoveredUrls: urls(20000),
  selectedUrls: urls(37).map((u) => u.url),
  sampledUrls: urls(37).map((u) => u.url),
  ...over,
});

describe('runSummary', () => {
  it('drops the three URL lists and keeps everything else', () => {
    const s = runSummary(run()) as Record<string, unknown>;
    expect(s.discoveredUrls).toBeUndefined();
    expect(s.selectedUrls).toBeUndefined();
    expect(s.sampledUrls).toBeUndefined();
    expect(s).toMatchObject({ id: 'sa-1', status: 'analyzing', totalPages: 37 });
  });
});

describe('runForCurationPage', () => {
  // The Verge, 2026-10-06: 50,359 discovered URLs went to the browser with
  // every poll, although section curation never reads them.
  it('sends no discovered list when the run has sections', () => {
    expect(runForCurationPage(run({ status: 'awaiting_curation' })).discoveredUrls).toBeNull();
  });

  it('sends no discovered list once curation is done', () => {
    expect(runForCurationPage(run({ sections: null })).discoveredUrls).toBeNull();
  });

  it('sends it to an older run that picks pages from the list', () => {
    const r = runForCurationPage(run({ status: 'awaiting_curation', sections: null }));
    expect(r.discoveredUrls).toHaveLength(20000);
    expect((r as Record<string, unknown>).selectedUrls).toBeUndefined();
  });
});

describe('pageScores', () => {
  it('keeps only the three scores a page row shows', () => {
    expect(
      pageScores({
        overall: 76,
        content_score: 67.1,
        crawlability_score: 85,
        snapshot: { big: 'x' },
        apiKeyId: 'secret-ish',
      }),
    ).toEqual({ overall: 76, content_score: 67.1, crawlability_score: 85 });
  });

  it('returns null for a report without scores', () => {
    expect(pageScores(null)).toBeNull();
  });
});
