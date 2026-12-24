import { describe, it, expect, vi, beforeEach } from 'vitest';

/** Which queries run. The list itself is tested through the view (view.test.ts). */
const h = vi.hoisted(() => ({
  sumPageRows: vi.fn(),
  loadPageFindings: vi.fn(),
  scannedHost: vi.fn(),
  scannedPageKeys: vi.fn(),
}));
vi.mock('./pageSums', () => ({ sumPageRows: h.sumPageRows }));
vi.mock('../findings/pageFindings', () => ({
  loadPageFindings: h.loadPageFindings,
  scannedHost: h.scannedHost,
  scannedPageKeys: h.scannedPageKeys,
  pageKey: (url: string) => url,
}));

import { loadFixFirst } from './fixFirst';

const query = {
  domainId: 'd1',
  source: 'cloudflare',
  range: { start: '2026-11-25', end: '2026-12-22' },
};
const SUM = {
  path: '/a',
  visits: 3,
  bots: ['OAI-SearchBot'],
  lastReadDay: '2026-12-22',
  lastErrorDay: null,
  errorStatus: null,
  errorVisits: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  h.scannedPageKeys.mockResolvedValue(new Set());
});

describe('loadFixFirst', () => {
  it('asks for no findings and no host when the site has no page sums', async () => {
    h.sumPageRows.mockResolvedValue([]);
    expect(await loadFixFirst('u1', 'example.com', query)).toEqual([]);
    expect(h.loadPageFindings).not.toHaveBeenCalled();
    expect(h.scannedHost).not.toHaveBeenCalled();
    expect(h.scannedPageKeys).not.toHaveBeenCalled();
  });

  it('reads the findings and the host at the same time', async () => {
    h.sumPageRows.mockResolvedValue([SUM]);
    let giveFindings: (value: object) => void = () => undefined;
    h.loadPageFindings.mockReturnValue(new Promise((resolve) => (giveFindings = resolve)));
    h.scannedHost.mockResolvedValue('example.com');
    const pages = loadFixFirst('u1', 'example.com', query);
    await vi.waitFor(() => expect(h.loadPageFindings).toHaveBeenCalled());
    expect(h.scannedHost).toHaveBeenCalledWith('u1', 'd1', 'example.com');
    giveFindings({ any: false, byPage: new Map() });
    expect(await pages).toMatchObject([{ url: 'https://example.com/a', visits: 3 }]);
  });
});
