import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  mockGetAnalysisReport,
  mockGetDomain,
  mockFindLatestCompleteRun,
  mockLoadRunPages,
  mockFetcher,
  apiUser,
  credential,
} = vi.hoisted(() => ({
  mockGetAnalysisReport: vi.fn(),
  mockGetDomain: vi.fn(),
  mockFindLatestCompleteRun: vi.fn(),
  mockLoadRunPages: vi.fn(),
  mockFetcher: vi.fn(),
  apiUser: { id: 'user-1', role: 'user', plan: 'pro' },
  /** `domainId` set means a one-site credential. */
  /** `teamOwnerId` set: the key belongs to a member (free plan) of that owner (`apiUser.plan`). */
  credential: { domainId: null as string | null, teamOwnerId: null as string | null },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return { normalizeHostname: actual.normalizeHostname, getDomain: mockGetDomain };
});
vi.mock('../services/siteFixPlanLoader', () => ({
  findLatestCompleteRun: mockFindLatestCompleteRun,
  loadRunPages: mockLoadRunPages,
}));
vi.mock('../services/findings/verifyService', () => ({ defaultFetcher: mockFetcher }));
vi.mock('../services/usageService', () => ({ resolveEffectivePlan: (plan: string) => plan }));
vi.mock('../middleware/apiKeyAuth', () => ({
  requireScope: () => (req: any, _res: any, next: any) => {
    if (credential.teamOwnerId) {
      withMemberAccount(
        req,
        { id: 'member-1', role: 'user', plan: 'free' },
        { ...apiUser, id: credential.teamOwnerId },
      );
    } else {
      withOwnerAccount(req, apiUser);
    }
    req.apiKey = {
      id: 'key-1',
      scopes: ['report:read', 'domain:read'],
      userId: 'user-1',
      domainId: credential.domainId,
    };
    next();
  },
}));

import artifactsRouter from '../routes/apiV1Artifacts';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

const REPORT_ID = '11111111-1111-1111-1111-111111111111';
const DOMAIN_ID = '22222222-2222-2222-2222-222222222222';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(artifactsRouter);
  return app;
}

describe('GET /artifacts/:kind', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = null;
    credential.teamOwnerId = null;
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://example.com/post',
      contentAuthor: 'Jane Roe',
      deterministicData: {
        enhanced_schema_analysis: { likelyPageType: 'Article' },
        structural_signals: { heading_details: [{ level: 1, text: 'How widgets work' }] },
      },
    });
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: 'https://example.com/robots.txt',
      body: 'User-agent: OAI-SearchBot\nDisallow: /',
    });
  });

  it('returns an artifact of an owner report for a key of a team member', async () => {
    credential.teamOwnerId = 'owner-1';
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'owner-1',
      url: 'https://example.com/post',
    });

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(mockGetAnalysisReport).toHaveBeenCalledWith(
      REPORT_ID,
      expect.objectContaining({ userId: 'owner-1' }),
    );
  });

  it('returns a robots.txt that unblocks AI crawlers', async () => {
    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.filename).toBe('robots.txt');
    expect(res.body.data.content).toContain('Allow: /');
    expect(res.body.data.changed).toBe(true);
    expect(mockFetcher).toHaveBeenCalledWith('https://example.com/robots.txt');
  });

  it('still answers when the site serves no robots.txt', async () => {
    mockFetcher.mockResolvedValue({ status: 404, finalUrl: '', body: '' });

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.notes.join(' ')).toMatch(/no robots\.txt/i);
  });

  it('builds JSON-LD from what the scan measured and flags the rest', async () => {
    const res = await request(makeApp()).get(`/artifacts/jsonld?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.content).toContain('"@type": "Article"');
    expect(res.body.data.content).toContain('How widgets work');
    expect(res.body.data.content).toContain('Jane Roe');
    expect(res.body.data.needsHumanInput).toBe(true);
  });

  it('lists a site’s real pages in llms.txt', async () => {
    mockGetDomain.mockResolvedValue({ id: DOMAIN_ID, userId: 'user-1', hostname: 'example.com' });
    mockFindLatestCompleteRun.mockResolvedValue({ id: 'run-1', domainId: DOMAIN_ID });
    mockLoadRunPages.mockResolvedValue([
      {
        url: 'https://example.com/docs/start',
        pageType: 'documentation',
        title: 'Getting started',
      },
      { url: 'https://example.com/pricing', pageType: 'commercial', title: null },
    ]);

    const res = await request(makeApp()).get(`/artifacts/llms_txt?domainId=${DOMAIN_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.content).toContain('# example.com');
    expect(res.body.data.content).toContain('https://example.com/docs/start');
    expect(res.body.data.content).toContain('Getting started');
    expect(res.body.data.content).toContain('https://example.com/pricing');
  });

  it('builds the same page-aware robots.txt the web report does', async () => {
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://example.com/blog/post',
      deterministicData: {
        crawlability_analysis: { robotsAnalysis: { blockedGenerativeAgents: ['PerplexityBot'] } },
      },
    });
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: 'https://example.com/robots.txt',
      body: 'User-agent: PerplexityBot\nDisallow: /blog/',
    });

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.content).toContain('Allow: /blog/post$');
  });

  it('unblocks every crawler the scan flagged, not just the default list', async () => {
    mockGetAnalysisReport.mockResolvedValue({
      id: REPORT_ID,
      userId: 'user-1',
      url: 'https://example.com/post',
      deterministicData: {
        crawlability_analysis: { robotsAnalysis: { blockedGenerativeAgents: ['Claude-User'] } },
      },
    });
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: 'https://example.com/robots.txt',
      body: 'User-agent: Claude-User\nDisallow: /',
    });

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.summary).toEqual([
      'Unblocks Claude-User',
      'Adds your sitemap',
      'Adds AI usage preferences (Content-Signal) to 2 groups',
      'Your other rules stay exactly as written',
    ]);
  });

  it('rejects an unknown artifact kind', async () => {
    const res = await request(makeApp()).get(`/artifacts/favicon?reportId=${REPORT_ID}`);
    expect(res.status).toBe(400);
  });

  it('answers 404 for a report the key does not own', async () => {
    mockGetAnalysisReport.mockResolvedValue({ id: REPORT_ID, userId: 'someone-else' });

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(404);
  });

  it('asks free plans to upgrade', async () => {
    apiUser.plan = 'free';

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(402);
    expect(mockFetcher).not.toHaveBeenCalled();
  });

  it('needs a source to work from', async () => {
    const res = await request(makeApp()).get('/artifacts/robots_txt');
    expect(res.status).toBe(400);
  });
});

describe('GET /artifacts/:kind with a one-site credential', () => {
  const OTHER_DOMAIN_ID = '33333333-3333-3333-3333-333333333333';

  beforeEach(() => {
    vi.clearAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = DOMAIN_ID;
    mockGetDomain.mockImplementation(async (id: string) =>
      id === DOMAIN_ID
        ? { id, userId: 'user-1', hostname: 'example.com', archivedAt: null }
        : { id, userId: 'user-1', hostname: 'other.com', archivedAt: null },
    );
    mockFindLatestCompleteRun.mockResolvedValue(null);
    mockFetcher.mockResolvedValue({ status: 404, finalUrl: '', body: '' });
  });

  const report = (url: string) => ({ id: REPORT_ID, userId: 'user-1', url });

  it('hides a report on another host', async () => {
    mockGetAnalysisReport.mockResolvedValue(report('https://other.com/post'));

    const res = await request(makeApp()).get(`/artifacts/robots_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(404);
    expect(mockFetcher).not.toHaveBeenCalled();
  });

  it('serves a report on the bound host, www or not', async () => {
    mockGetAnalysisReport.mockResolvedValue(report('https://www.example.com/post'));

    const res = await request(makeApp()).get(`/artifacts/llms_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(200);
  });

  it("hides a sibling domain's files", async () => {
    const res = await request(makeApp()).get(`/artifacts/llms_txt?domainId=${OTHER_DOMAIN_ID}`);

    expect(res.status).toBe(404);
    expect(mockFindLatestCompleteRun).not.toHaveBeenCalled();
  });

  it('serves the bound domain its own files', async () => {
    const res = await request(makeApp()).get(`/artifacts/llms_txt?domainId=${DOMAIN_ID}`);

    expect(res.status).toBe(200);
    expect(res.body.data.content).toContain('# example.com');
  });

  it('serves nothing once the bound domain is archived', async () => {
    mockGetDomain.mockResolvedValue(null);
    mockGetAnalysisReport.mockResolvedValue(report('https://example.com/post'));

    const res = await request(makeApp()).get(`/artifacts/llms_txt?reportId=${REPORT_ID}`);

    expect(res.status).toBe(404);
  });
});

describe('one-site refusals look like a missing id', () => {
  const OTHER_DOMAIN_ID = '33333333-3333-3333-3333-333333333333';
  const sameAnswer = (res: { status: number; body: any }) => ({
    status: res.status,
    body: { ...res.body, meta: undefined },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    apiUser.plan = 'pro';
  });

  async function compare(missing: () => void, sibling: () => void, path: string) {
    credential.domainId = null;
    missing();
    const gone = await request(makeApp()).get(path);
    credential.domainId = DOMAIN_ID;
    sibling();
    const other = await request(makeApp()).get(path);
    expect(other.status).toBe(404);
    expect(sameAnswer(other)).toEqual(sameAnswer(gone));
  }

  it('for a report', async () => {
    await compare(
      () => mockGetAnalysisReport.mockResolvedValue(undefined),
      () => {
        mockGetDomain.mockResolvedValue({
          id: DOMAIN_ID,
          userId: 'user-1',
          hostname: 'example.com',
          archivedAt: null,
        });
        mockGetAnalysisReport.mockResolvedValue({
          id: REPORT_ID,
          userId: 'user-1',
          url: 'https://other.com/post',
        });
      },
      `/artifacts/robots_txt?reportId=${REPORT_ID}`,
    );
  });

  it('for a domain', async () => {
    await compare(
      () => mockGetDomain.mockResolvedValue(null),
      () =>
        mockGetDomain.mockImplementation(async (id: string) => ({
          id,
          userId: 'user-1',
          hostname: id === DOMAIN_ID ? 'example.com' : 'other.com',
          archivedAt: null,
        })),
      `/artifacts/llms_txt?domainId=${OTHER_DOMAIN_ID}`,
    );
  });
});
