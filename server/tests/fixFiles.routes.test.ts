import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  mockGetAnalysisReport,
  mockGetDomain,
  mockListDomainsForUser,
  mockFindLatestCompleteRun,
  mockLoadRunPages,
  mockFetcher,
  mockIsUnlockedForUser,
  mockEnsureUnlockForScan,
  viewer,
} = vi.hoisted(() => ({
  mockGetAnalysisReport: vi.fn(),
  mockGetDomain: vi.fn(),
  mockListDomainsForUser: vi.fn(),
  mockFindLatestCompleteRun: vi.fn(),
  mockLoadRunPages: vi.fn(),
  mockFetcher: vi.fn(),
  mockIsUnlockedForUser: vi.fn(),
  mockEnsureUnlockForScan: vi.fn(),
  viewer: { user: null as null | { id: string; role: string; plan: string } },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetAnalysisReport } }));
vi.mock('../services/domainService', () => ({
  getDomain: mockGetDomain,
  listDomainsForUser: mockListDomainsForUser,
}));
vi.mock('../services/siteFixPlanLoader', () => ({
  findLatestCompleteRun: mockFindLatestCompleteRun,
  loadRunPages: mockLoadRunPages,
}));
vi.mock('../services/findings/verifyService', () => ({ defaultFetcher: mockFetcher }));
vi.mock('../services/usageService', () => ({
  resolveEffectivePlan: (plan?: string | null) => plan || 'free',
}));
// Every viewer holds a free full-report unlock grant for every site, so the
// tests below prove a grant never opens the files (spec decision 1).
vi.mock('../services/unlockService', async () => ({
  ...(await vi.importActual<typeof import('../services/unlockService')>(
    '../services/unlockService',
  )),
  isUnlockedForUser: mockIsUnlockedForUser,
  ensureUnlockForScan: mockEnsureUnlockForScan,
}));
vi.mock('../middleware/securityMiddleware', () => ({ getClientIp: () => '203.0.113.7' }));
vi.mock('../auth', () => ({
  optionalAuthenticateToken: (req: any, _res: any, next: any) => {
    if (viewer.user) req.user = viewer.user;
    next();
  },
  authenticateToken: (req: any, res: any, next: any) => {
    if (!viewer.user) return res.status(401).json({ message: 'Authentication required' });
    req.user = viewer.user;
    next();
  },
}));

import { createFixFilesRouter } from '../routes/fixFiles';
import { clearRobotsCache } from '../services/findings/reportArtifacts';

const REPORT_ID = '11111111-1111-1111-1111-111111111111';
const DOMAIN_ID = '22222222-2222-2222-2222-222222222222';
const SITE_HEADLINE = 'Unmistakable Widget Headline';
const SITE_AUTHOR = 'Zelda Quixote-Marsh';
const SITE_RULE = '/private-zone-7781';

const REPORT = {
  id: REPORT_ID,
  userId: null,
  status: 'complete',
  url: 'https://www.example.com/post',
  contentAuthor: SITE_AUTHOR,
  deterministicData: {
    enhanced_schema_analysis: { likelyPageType: 'Article' },
    structural_signals: { heading_details: [{ level: 1, text: SITE_HEADLINE }] },
    crawlability_analysis: {
      robotsAnalysis: { blockedGenerativeAgents: ['GPTBot', 'anthropic-ai'] },
    },
  },
};

const ROBOTS = [
  'User-agent: GPTBot',
  'Disallow: /',
  '',
  'User-agent: anthropic-ai',
  'Disallow: /',
  '',
  'User-agent: *',
  `Disallow: ${SITE_RULE}`,
].join('\n');

const PRO = { id: 'user-1', role: 'user', plan: 'pro' };
const FREE = { id: 'user-2', role: 'user', plan: 'free' };

function makeApp() {
  const app = express();
  app.use(createFixFilesRouter());
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearRobotsCache();
  viewer.user = null;
  mockGetAnalysisReport.mockResolvedValue(REPORT);
  mockListDomainsForUser.mockResolvedValue([]);
  mockFetcher.mockResolvedValue({ status: 200, finalUrl: '', body: ROBOTS });
  mockIsUnlockedForUser.mockResolvedValue(true);
  mockEnsureUnlockForScan.mockResolvedValue({ unlocked: true, granted: true });
});

describe('GET /api/report/:jobId/fix-files', () => {
  it('shows an anonymous viewer what would change, and nothing from the site', async () => {
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);

    expect(res.status).toBe(200);
    expect(res.body.locked).toBe(true);
    expect(res.body.files.map((f: any) => f.kind)).toEqual(['robots_txt', 'jsonld']);
    for (const file of res.body.files) {
      expect(file.content).toBeNull();
      expect(file.notes).toBeNull();
      expect(file.summary.length).toBeGreaterThan(0);
    }
    expect(res.body.files[0].summary[0]).toBe('Unblocks GPTBot, anthropic-ai');
    expect(res.body.llms).toEqual({ available: false, reason: 'site_analysis', domainId: null });

    const body = JSON.stringify(res.body);
    expect(body).not.toContain(SITE_HEADLINE);
    expect(body).not.toContain(SITE_AUTHOR);
    expect(body).not.toContain(SITE_RULE);
  });

  it('keeps files locked for a signed-in free viewer', async () => {
    viewer.user = FREE;
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);
    expect(res.body.locked).toBe(true);
    expect(res.body.files.every((f: any) => f.content === null)).toBe(true);
  });

  it('keeps files locked for a free viewer holding an unlock grant (spec decision 1)', async () => {
    viewer.user = FREE;
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);

    expect(res.status).toBe(200);
    expect(res.body.locked).toBe(true);
    expect(res.body.files.length).toBeGreaterThan(0);
    for (const file of res.body.files) {
      expect(file.content).toBeNull();
      expect(file.notes).toBeNull();
    }
  });

  it('still answers, without a site link, when the domain lookup fails', async () => {
    viewer.user = PRO;
    mockListDomainsForUser.mockRejectedValue(new Error('db down'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);

    expect(res.status).toBe(200);
    expect(res.body.llms.domainId).toBeNull();
    expect(res.body.files[0].content).toContain('User-agent: anthropic-ai');
    expect(errors).toHaveBeenCalledWith('Error matching fix-files domain:', expect.any(Error));
    errors.mockRestore();
  });

  it('gives a Pro viewer the files and the notes', async () => {
    viewer.user = PRO;
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);

    expect(res.body.locked).toBe(false);
    const [robots, jsonld] = res.body.files;
    expect(robots.content).toContain('User-agent: anthropic-ai');
    expect(robots.content).toContain(`Disallow: ${SITE_RULE}`);
    expect(robots.notes.length).toBeGreaterThan(0);
    expect(jsonld.content).toContain(SITE_HEADLINE);
    expect(jsonld.contentType).toBe('text/html');
  });

  it('links a Pro viewer to their site even when one side has www.', async () => {
    viewer.user = PRO;
    mockListDomainsForUser.mockResolvedValue([{ id: DOMAIN_ID, hostname: 'example.com' }]);
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);
    expect(res.body.llms.domainId).toBe(DOMAIN_ID);
  });

  it('rejects a malformed id, a missing report and an unfinished one, without fetching', async () => {
    expect((await request(makeApp()).get('/api/report/not-a-uuid/fix-files')).status).toBe(400);

    mockGetAnalysisReport.mockResolvedValueOnce(undefined);
    expect((await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`)).status).toBe(404);

    mockGetAnalysisReport.mockResolvedValueOnce({ ...REPORT, status: 'processing' });
    expect((await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`)).status).toBe(409);

    expect(mockFetcher).not.toHaveBeenCalled();
  });

  it('never writes a robots.txt it could not read', async () => {
    viewer.user = PRO;
    mockFetcher.mockResolvedValue({ status: 503, finalUrl: '', body: '' });
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);

    const robots = res.body.files[0];
    expect(robots.changed).toBe(false);
    expect(robots.unreadable).toBe(true);
    expect(robots.content).toBeNull();
    expect(res.body.files[1].unreadable).toBe(false);
    expect(robots.summary[0]).toMatch(/couldn't read your robots\.txt/);
  });

  it('writes a fresh robots.txt for Pro when the site has none', async () => {
    viewer.user = PRO;
    mockFetcher.mockResolvedValue({ status: 404, finalUrl: '', body: '' });
    const res = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);
    expect(res.body.files[0].content).toContain('User-agent: *');
  });

  it('warns everyone about an oversize robots.txt, and gives only Pro the allow-all file', async () => {
    mockFetcher.mockResolvedValue({
      status: 200,
      finalUrl: '',
      body: `${ROBOTS}\n# ${'a'.repeat(600 * 1024)}`,
    });

    const anon = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);
    const anonRobots = anon.body.files[0];
    expect(anonRobots.summary[0]).toMatch(/over 500 KiB/);
    expect(anonRobots.content).toBeNull();
    expect(JSON.stringify(anon.body)).not.toContain(SITE_RULE);

    clearRobotsCache();
    viewer.user = PRO;
    const pro = await request(makeApp()).get(`/api/report/${REPORT_ID}/fix-files`);
    const proRobots = pro.body.files[0];
    expect(proRobots.changed).toBe(true);
    expect(proRobots.needsHumanInput).toBe(true);
    expect(proRobots.content).toContain(
      'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /',
    );
    expect(proRobots.content).not.toContain(SITE_RULE);
  });

  it('fetches robots.txt once for repeated views of one site', async () => {
    const app = makeApp();
    await request(app).get(`/api/report/${REPORT_ID}/fix-files`);
    await request(app).get(`/api/report/${REPORT_ID}/fix-files`);
    expect(mockFetcher).toHaveBeenCalledTimes(1);
  });

  it('rate limits anonymous viewers at 30 requests per 10 minutes', async () => {
    const app = makeApp();
    for (let i = 0; i < 30; i++) {
      expect((await request(app).get(`/api/report/${REPORT_ID}/fix-files`)).status).toBe(200);
    }
    const blocked = await request(app).get(`/api/report/${REPORT_ID}/fix-files`);
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/too many requests/i);
  });
});

describe('GET /api/domains/:id/fix-files', () => {
  const DOMAIN = { id: DOMAIN_ID, userId: 'user-1', hostname: 'example.com' };

  beforeEach(() => {
    mockGetDomain.mockResolvedValue(DOMAIN);
    mockFindLatestCompleteRun.mockResolvedValue({ id: 'run-1', domainId: DOMAIN_ID });
    mockLoadRunPages.mockResolvedValue([
      {
        url: 'https://example.com/docs/start',
        pageType: 'documentation',
        title: 'Getting started',
      },
    ]);
  });

  it('needs a signed-in user', async () => {
    expect((await request(makeApp()).get(`/api/domains/${DOMAIN_ID}/fix-files`)).status).toBe(401);
  });

  it('hides another user’s domain', async () => {
    viewer.user = { ...PRO, id: 'someone-else' };
    expect((await request(makeApp()).get(`/api/domains/${DOMAIN_ID}/fix-files`)).status).toBe(404);
  });

  it('builds llms.txt from the latest site analysis for Pro', async () => {
    viewer.user = PRO;
    const res = await request(makeApp()).get(`/api/domains/${DOMAIN_ID}/fix-files`);

    expect(res.status).toBe(200);
    expect(res.body.files.map((f: any) => f.kind)).toEqual(['robots_txt', 'llms_txt']);
    const llms = res.body.files[1];
    expect(llms.content).toContain('https://example.com/docs/start');
    expect(llms.notes.join(' ')).toContain('rel="describedby"');
    expect(res.body.llms).toEqual({ available: true, reason: null, domainId: DOMAIN_ID });
  });

  it('says when there is no site analysis yet', async () => {
    viewer.user = PRO;
    mockFindLatestCompleteRun.mockResolvedValue(null);
    const res = await request(makeApp()).get(`/api/domains/${DOMAIN_ID}/fix-files`);

    expect(res.body.files.map((f: any) => f.kind)).toEqual(['robots_txt']);
    expect(res.body.llms).toEqual({ available: false, reason: 'no_run', domainId: DOMAIN_ID });
    expect(mockLoadRunPages).not.toHaveBeenCalled();
  });

  it('locks files for an owner whose plan no longer includes them', async () => {
    viewer.user = { ...FREE, id: 'user-1' };
    const res = await request(makeApp()).get(`/api/domains/${DOMAIN_ID}/fix-files`);
    expect(res.body.locked).toBe(true);
    expect(res.body.files.every((f: any) => f.content === null)).toBe(true);
  });
});
