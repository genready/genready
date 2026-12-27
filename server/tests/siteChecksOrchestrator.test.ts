import { vi, describe, it, expect } from 'vitest';

// The checks fetch the homepage and the listed links when a test does not
// pass its own fetcher. Without this mock those requests went to the real
// x.com on every run (23 connections), and the result depended on the network.
vi.mock('../utils/fetchWithTimeout', () => ({
  fetchWithTimeout: vi.fn(async () => {
    throw new Error('no network in tests');
  }),
}));
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { computeSiteChecks } from '../services/siteChecks';

describe('computeSiteChecks', () => {
  it('computes all four checks and stamps version/computedAt', async () => {
    vi.mocked(fetchWithTimeout).mockImplementationOnce(async () => new Response('<h1>Home</h1>'));
    const result = await computeSiteChecks({
      hostname: 'x.com',
      robotsTxt: 'User-agent: OAI-SearchBot\nDisallow: /',
      discovered: [{ url: 'https://x.com/', pageType: 'homepage' }],
      pages: [
        {
          url: 'https://x.com/',
          pageType: 'homepage',
          schemaTypesFound: ['WebSite'],
          agentReadiness: { mcpServerCard: { status: 'detected' } },
        },
      ],
      fetchText: async () => null, // llms.txt missing
    });
    expect(result.version).toBe(1);
    expect(new Date(result.computedAt).getTime()).toBeGreaterThan(0);
    expect(result.llmsTxt.status).toBe('fail');
    expect(result.aiAccess.status).toBe('fail');
    expect(result.schemaConsistency.status).toBe('pass');
    expect(result.agentStandards.status).toBe('pass');
  });

  it('reads robots.txt also for the pages without a scan result', async () => {
    const result = await computeSiteChecks({
      hostname: 'x.com',
      robotsTxt: 'User-agent: OAI-SearchBot\nDisallow: /private',
      discovered: [],
      pages: [{ url: 'https://x.com/', pageType: 'homepage', schemaTypesFound: [] }],
      unscannedUrls: ['https://x.com/private/a'],
      fetchText: async () => null,
    });
    expect(result.aiAccess).toMatchObject({ status: 'fail', totalBlockedPages: 1 });
  });

  it('isolates a throwing check as status error without failing the rest', async () => {
    const result = await computeSiteChecks({
      hostname: 'x.com',
      robotsTxt: null,
      discovered: [{ url: 'https://x.com/', pageType: 'homepage' }],
      pages: [{ url: 'https://x.com/', pageType: 'homepage', schemaTypesFound: [] }],
      fetchText: async () => {
        throw new Error('boom');
      },
    });
    expect(result.llmsTxt.status).toBe('error');
    expect(result.aiAccess.status).toBe('pass');
    expect(result.agentStandards.status).toBe('warn');
  });

  it('gives no answer on AI access when robots.txt could not be read', async () => {
    const result = await computeSiteChecks({
      hostname: 'x.com',
      robotsTxt: null,
      robotsUnread: true,
      discovered: [],
      pages: [
        { url: 'https://x.com/', pageType: 'homepage', schemaTypesFound: [], wafBlocked: true },
      ],
      fetchText: async () => null,
    });
    expect(result.aiAccess).toEqual({ status: 'error', firewallBlockedPages: 1 });
  });
});
