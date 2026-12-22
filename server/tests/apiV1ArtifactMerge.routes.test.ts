import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  mockGetReport,
  mockGetDomain,
  mockFetchRobots,
  mockGenerate,
  mockGuard,
  real,
  apiUser,
  credential,
  stores,
} = vi.hoisted(() => ({
  stores: [] as Array<{ hits: Map<string, number> }>,
  real: {} as { generate: (...a: any[]) => any; guard: (...a: any[]) => any },
  mockGetReport: vi.fn(),
  mockGetDomain: vi.fn(),
  mockFetchRobots: vi.fn(),
  mockGenerate: vi.fn(),
  mockGuard: vi.fn(),
  apiUser: { id: 'user-1', role: 'user', plan: 'pro' },
  /** `teamOwnerId` set: the key belongs to a member (free plan) of that owner (`apiUser.plan`). */
  credential: { domainId: null as string | null, teamOwnerId: null as string | null },
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
// The real store needs a database; this one counts in memory per key.
vi.mock('../middleware/pgRateLimitStore', () => ({
  PgRateLimitStore: class {
    hits = new Map<string, number>();
    windowMs = 0;
    constructor() {
      stores.push(this);
    }
    init(o: { windowMs: number }) {
      this.windowMs = o.windowMs;
    }
    async increment(key: string) {
      const n = (this.hits.get(key) ?? 0) + 1;
      this.hits.set(key, n);
      return { totalHits: n, resetTime: new Date(Date.now() + this.windowMs) };
    }
    async decrement(key: string) {
      this.hits.set(key, Math.max((this.hits.get(key) ?? 0) - 1, 0));
    }
    async resetKey(key: string) {
      this.hits.delete(key);
    }
  },
}));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return { normalizeHostname: actual.normalizeHostname, getDomain: mockGetDomain };
});
vi.mock('../services/usageService', () => ({ resolveEffectivePlan: (plan: string) => plan }));
vi.mock('../storage', () => ({ storage: { getAnalysisReport: mockGetReport } }));
vi.mock('../services/findings/reportArtifacts', async (orig) => {
  const actual = await orig<typeof import('../services/findings/reportArtifacts')>();
  return { ...actual, fetchRobots: mockFetchRobots };
});
vi.mock('../services/findings/artifacts', async (orig) => {
  const actual = await orig<typeof import('../services/findings/artifacts')>();
  real.generate = actual.generateRobotsTxt;
  mockGenerate.mockImplementation(actual.generateRobotsTxt);
  return { ...actual, generateRobotsTxt: mockGenerate };
});
vi.mock('../services/findings/robotsAccessGuard', async (orig) => {
  const actual = await orig<typeof import('../services/findings/robotsAccessGuard')>();
  real.guard = actual.nonAiAccessChanges;
  mockGuard.mockImplementation(actual.nonAiAccessChanges);
  return { ...actual, nonAiAccessChanges: mockGuard };
});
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
      scopes: ['report:read'],
      userId: 'user-1',
      domainId: credential.domainId,
    };
    next();
  },
}));

import { sha256 } from '../services/findings/mergeDiff';
import router from '../routes/apiV1ArtifactMerge';
import { RobotsGuardTooLargeError } from '../services/findings/robotsAccessGuard';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

const D1 = '11111111-1111-1111-1111-111111111111';
const D2 = '22222222-2222-2222-2222-222222222222';
const BASE = 'User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n';
const URL = '/artifacts/robots_txt/merge';

function app() {
  const a = express();
  a.use(express.json({ limit: '600kb' }));
  a.use(router);
  return a;
}
const post = (body: unknown) =>
  request(app())
    .post(URL)
    .send(body as object);
const body = (content = BASE, extra: object = {}) => ({
  domainId: D1,
  base: { mode: 'virtual', content },
  ...extra,
});
beforeEach(() => stores.forEach((st) => st.hits.clear()));
const strip = (b: any) => {
  const c = JSON.parse(JSON.stringify(b));
  delete c.meta;
  delete c.requestId;
  if (c.error) delete c.error.requestId;
  return c;
};

describe('POST /artifacts/robots_txt/merge', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = null;
    credential.teamOwnerId = null;
    mockGetDomain.mockImplementation(async (id: string) =>
      id === D1 || id === D2
        ? { id, userId: 'user-1', hostname: id === D1 ? 'example.com' : 'other.com' }
        : undefined,
    );
    mockFetchRobots.mockResolvedValue({ kind: 'ok', body: BASE });
    mockGenerate.mockImplementation(real.generate);
    mockGuard.mockImplementation(real.guard);
  });

  it('builds the new file from the supplied base', async () => {
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(res.body.data.content).toContain(
      'Content-Signal: search=yes, ai-input=yes, ai-train=no',
    );
    expect(res.body.data.checks.nonAiAccessUnchanged).toBe(true);
    expect(res.body.data.live.differsFromBase).toBe(false);
    expect(res.body.data.diff).toContain('+Content-Signal');
    expect(res.body.data.baseSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('merges a site of the owner for a key of a team member, on the plan of the owner', async () => {
    credential.teamOwnerId = 'owner-1';
    mockGetDomain.mockImplementation(async (id: string) => ({
      id,
      userId: 'owner-1',
      hostname: 'example.com',
    }));
    const res = await post(body());
    expect(res.status).toBe(200);
  });

  it('does not find a site of the member row', async () => {
    credential.teamOwnerId = 'owner-1';
    const res = await post(body());
    expect(res.status).toBe(404);
  });

  it('leaves Content-Signal out when asked', async () => {
    const res = await post(body(BASE, { options: { contentSignal: false } }));
    expect(res.body.data.content).not.toContain('Content-Signal');
  });

  it('reports a live file that differs from the base', async () => {
    mockFetchRobots.mockResolvedValue({
      kind: 'ok',
      body: '# BEGIN Cloudflare Managed content\nUser-agent: *\n',
    });
    const res = await post(body());
    expect(res.body.data.live.differsFromBase).toBe(true);
  });

  it('still merges when the live fetch throws', async () => {
    mockFetchRobots.mockRejectedValue(new Error('boom'));
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(res.body.data.live).toEqual({ sha256: null, differsFromBase: false });
  });

  it('refuses Free before generating', async () => {
    apiUser.plan = 'free';
    const res = await post(body());
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PLAN_REQUIRED');
    expect(mockFetchRobots).not.toHaveBeenCalled();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('refuses an oversized base', async () => {
    const res = await post(body('x'.repeat(512_001)));
    expect(res.status).toBe(400);
  });

  it('answers 422 for a base over the guard cap (100 KiB)', async () => {
    const big = 'User-agent: *\n' + '# padding line\n'.repeat(7000);
    expect(big.length).toBeGreaterThan(100 * 1024);
    const res = await post(body(big));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UNSAFE_MERGE');
    expect(res.body.error.message).toBe(
      'This robots.txt is too large or complex for an automatic change. Change it by hand.',
    );
    expect(res.body.data?.content).toBeUndefined();
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('fails closed on an unexpected guard error without leaking its message', async () => {
    mockGuard.mockImplementationOnce(() => {
      throw new Error('secret https://example.com/private');
    });
    const res = await post(body());
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UNSAFE_MERGE');
    expect(res.body.error.message).toBe(
      'GenReady could not check this change safely, so it was not made.',
    );
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('fails closed on a too-large guard error', async () => {
    mockGuard.mockImplementationOnce(() => {
      throw new RobotsGuardTooLargeError('https://example.com/x');
    });
    const res = await post(body());
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).not.toContain('example.com');
  });

  it('builds a canonical origin for an upper-case host with a port', async () => {
    mockGetDomain.mockResolvedValue({ id: D1, userId: 'user-1', hostname: 'EXAMPLE.com:8443' });
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(mockGuard.mock.calls[0][2]).toBe('https://example.com:8443');
  });

  it('refuses a merge that would open Googlebot', async () => {
    mockGenerate.mockReturnValue({
      kind: 'robots_txt',
      filename: 'robots.txt',
      contentType: 'text/plain',
      content: 'User-agent: *\nAllow: /\n',
      changed: true,
      containsSiteText: false,
      needsHumanInput: false,
      notes: [],
      summary: [],
    });
    const res = await post(body('User-agent: *\nDisallow: /\n'));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('UNSAFE_MERGE');
    expect(res.body.error.details.changes.length).toBeGreaterThan(0);
    expect(res.body.error.details.changes.length).toBeLessThanOrEqual(5);
  });

  it('treats a CRLF live file as equal to an LF base', async () => {
    mockFetchRobots.mockResolvedValue({ kind: 'ok', body: BASE.replace(/\n/g, '\r\n') });
    const res = await post(body());
    expect(res.body.data.live.differsFromBase).toBe(false);
  });

  describe('line endings and BOM', () => {
    const CRLF_DONE =
      'User-agent: *\r\nContent-Signal: search=yes, ai-input=yes, ai-train=no\r\nDisallow: /wp-admin/\r\n\r\nSitemap: https://example.com/sitemap.xml\r\n';

    it('reports no change for a CRLF base that is already right', async () => {
      const res = await post(body(CRLF_DONE));
      expect(res.status).toBe(200);
      expect(res.body.data.changed).toBe(false);
      expect(res.body.data.diff).toBe('');
      expect(res.body.data.baseSha256).toBe(sha256(CRLF_DONE));
    });

    it('reports a change and a diff for a CRLF base that needs one', async () => {
      const res = await post(body('User-agent: *\r\nDisallow: /wp-admin/\r\n'));
      expect(res.body.data.changed).toBe(true);
      expect(res.body.data.diff).toContain('+Content-Signal');
    });

    it('treats a BOM-only difference as no change', async () => {
      const res = await post(body('\uFEFF' + CRLF_DONE.replace(/\r\n/g, '\n')));
      expect(res.body.data.changed).toBe(false);
      expect(res.body.data.diff).toBe('');
    });

    it('shows a real change in a BOM base without identical-looking lines', async () => {
      const res = await post(body('\uFEFFUser-agent: *\nDisallow: /wp-admin/\n'));
      expect(res.body.data.changed).toBe(true);
      expect(res.body.data.diff).toContain('+Content-Signal');
      expect(res.body.data.diff).not.toMatch(/^-User-agent/m);
    });
  });

  describe('bound credential', () => {
    it('works for its own domain', async () => {
      credential.domainId = D1;
      const res = await post(body());
      expect(res.status).toBe(200);
    });

    it('refuses another domain with the same answer as a missing one', async () => {
      credential.domainId = D2;
      const other = await post(body());
      credential.domainId = null;
      mockGetDomain.mockImplementation(async (id: string) =>
        id === D2 ? { id, userId: 'user-1', hostname: 'other.com' } : undefined,
      );
      const missing = await post(body());
      expect(other.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(strip(other.body)).toEqual(strip(missing.body));
      expect(other.body.error.message).toBe('Domain not found');
      expect(mockFetchRobots).not.toHaveBeenCalled();
    });

    it('refuses a domain owned by someone else', async () => {
      credential.domainId = D1;
      mockGetDomain.mockResolvedValue({ id: D1, userId: 'user-2', hostname: 'example.com' });
      const res = await post(body());
      expect(res.status).toBe(404);
    });
  });
});

const R1 = '33333333-3333-3333-3333-333333333333';

function reportRow(
  o: {
    url?: string;
    pageType?: string;
    h1?: string;
    userId?: string;
    schemaTypes?: string[];
    missingProps?: string[];
  } = {},
) {
  return {
    id: R1,
    userId: o.userId ?? 'user-1',
    url: o.url ?? 'https://example.com/fix-a-tap/',
    deterministicData: {
      enhanced_schema_analysis: {
        likelyPageType: o.pageType ?? 'BlogPosting',
        ...(o.missingProps
          ? { richResultEligibility: { missingForEligibility: o.missingProps } }
          : {}),
      },
      ...(o.schemaTypes ? { schema_analysis: { schema_types_found: o.schemaTypes } } : {}),
      structural_signals: {
        heading_details: o.h1 ? [{ level: 1, text: o.h1 }] : [],
      },
    },
  };
}

describe('POST /artifacts/llms_txt/merge', () => {
  const site = {
    name: 'Example',
    tagline: 'Plumbing guides for homeowners.',
    pages: [
      { title: 'About', url: 'https://example.com/about/', type: 'page' },
      { title: 'Fix a tap', url: 'https://example.com/fix-a-tap/', type: 'post' },
    ],
  };
  const llms = (s: object = site, base: object = { mode: 'virtual', content: null }) =>
    request(app()).post('/artifacts/llms_txt/merge').send({ domainId: D1, base, site: s });

  beforeEach(() => {
    vi.resetAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = null;
    mockGetDomain.mockImplementation(async (id: string) =>
      id === D1 || id === D2
        ? { id, userId: 'user-1', hostname: id === D1 ? 'example.com' : 'other.com' }
        : undefined,
    );
  });

  it('builds llms.txt from WordPress pages, no site analysis needed', async () => {
    const res = await llms();
    expect(res.status).toBe(200);
    expect(res.body.data.content).toContain('# Example');
    expect(res.body.data.content).toContain('> Plumbing guides for homeowners.');
    expect(res.body.data.content).toContain('[Fix a tap](https://example.com/fix-a-tap/)');
    expect(res.body.data.missing).toEqual([]);
    expect(res.body.data.changed).toBe(true);
  });

  it('asks for a summary when the tagline is empty', async () => {
    const res = await llms({ ...site, tagline: '' });
    expect(res.body.data.needsHumanInput).toBe(true);
    expect(res.body.data.missing).toEqual(['summary']);
  });

  it('reports pages as missing when none are usable', async () => {
    const res = await llms({ ...site, pages: [] });
    expect(res.body.data.missing).toEqual(['pages']);
  });

  it('uses WordPress wording when there are no pages', async () => {
    const res = await llms({ ...site, pages: [] });
    const wording =
      'No published pages or posts were found. Publish a page, or add the pages you want AI agents to read first.';
    expect(res.body.data.notes).toEqual([wording]);
    expect(res.body.data.summary).toEqual([wording]);
    expect(JSON.stringify(res.body.data)).not.toContain('site analysis');
  });

  it('drops pages from another host and non-http URLs', async () => {
    const res = await llms({
      ...site,
      pages: [
        ...site.pages,
        { title: 'X', url: 'https://evil.com/x', type: 'page' },
        { title: 'Sub', url: 'https://blog.example.com/x', type: 'page' },
        { title: 'JS', url: 'javascript://example.com/%0Aalert(1)', type: 'page' },
        { title: 'FTP', url: 'ftp://example.com/f', type: 'page' },
      ],
    });
    const c = res.body.data.content as string;
    expect(c).not.toContain('evil.com');
    expect(c).not.toContain('blog.example.com');
    expect(c).not.toContain('javascript');
    expect(c).not.toContain('ftp:');
    expect(c).toContain('/about/');
  });

  it('keeps a multi-line tagline, name and title on one line each', async () => {
    const res = await llms({
      name: 'Ex\n## Injected',
      tagline: 'Line one\n\n## Evil\n- [x](https://evil.com)',
      pages: [{ title: 'A\n## B', url: 'https://example.com/a', type: 'page' }],
    });
    const lines = (res.body.data.content as string).split('\n');
    expect(lines.filter((l) => l.startsWith('## ')).sort()).toEqual(['## Pages']);
    expect(lines.filter((l) => l.startsWith('# '))).toEqual(['# Ex ## Injected']);
    expect(lines.filter((l) => l.startsWith('> '))).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith('- '))).toHaveLength(1);
  });

  describe('markdown injection', () => {
    const links = (c: string) => c.match(/\]\(([^)]*)\)/g) ?? [];
    it('a bracket title makes exactly one link, to the own host', async () => {
      const res = await llms({
        ...site,
        pages: [{ title: 'x](https://evil.com/) [y', url: 'https://example.com/a', type: 'page' }],
      });
      const c = res.body.data.content as string;
      expect(links(c.replace(/\\./g, ''))).toEqual(['](https://example.com/a)']);
      expect(c).toContain('x\\](https://evil.com/) \\[y');
    });
    it('keeps parentheses in titles, the site name and the tagline as typed', async () => {
      const res = await llms({
        name: 'Shop (EU)',
        tagline: 'Tools (and more)',
        pages: [{ title: 'Foo (Beta)', url: 'https://example.com/a', type: 'page' }],
      });
      const c = res.body.data.content as string;
      expect(c).toContain('[Foo (Beta)](https://example.com/a)');
      expect(c).toContain('# Shop (EU)');
      expect(c).toContain('> Tools (and more)');
      expect(c).not.toContain('\\(');
    });
    it('a title with a javascript link cannot form a link', async () => {
      const res = await llms({
        ...site,
        pages: [{ title: '](javascript:x)', url: 'https://example.com/a', type: 'page' }],
      });
      const c = res.body.data.content as string;
      expect(links(c.replace(/\\./g, ''))).toEqual(['](https://example.com/a)']);
      expect(c).toContain('[\\](javascript:x)](https://example.com/a)');
    });
    it('a tagline link is not a working link', async () => {
      const res = await llms({ ...site, tagline: 'See [x](https://evil.com)' });
      const quote = (res.body.data.content as string).split('\n').find((l) => l.startsWith('> '))!;
      expect(links(quote.replace(/\\./g, ''))).toEqual([]);
    });
    it('a URL with parens stays one valid link', async () => {
      const res = await llms({
        ...site,
        pages: [{ title: 'P', url: 'https://example.com/a)b(c d', type: 'page' }],
      });
      const c = res.body.data.content as string;
      expect(c).toContain('[P](https://example.com/a%29b%28c%20d)');
    });
    it('strips credentials from URLs', async () => {
      const res = await llms({
        ...site,
        pages: [{ title: 'P', url: 'https://user:pw@example.com/a', type: 'page' }],
      });
      const c = res.body.data.content as string;
      expect(c).toContain('[P](https://example.com/a)');
      expect(c).not.toContain('pw');
      expect(c).not.toContain('user');
    });
  });

  it('reports no change when the base is the same with CRLF', async () => {
    const first = await llms();
    const res = await llms(site, {
      mode: 'file',
      content: (first.body.data.content as string).replace(/\n/g, '\r\n'),
    });
    expect(res.body.data.changed).toBe(false);
    expect(res.body.data.diff).toBe('');
  });

  it('refuses Free before any work', async () => {
    apiUser.plan = 'free';
    expect((await llms()).status).toBe(402);
  });

  it('refuses a bound credential for another domain', async () => {
    credential.domainId = D2;
    const res = await llms();
    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('Domain not found');
  });
});

describe('POST /artifacts/jsonld/merge', () => {
  const wpFull = {
    title: 'Fix a tap',
    author: 'Ana',
    datePublished: '2026-09-01T10:00:00Z',
    dateModified: '2026-10-01T10:00:00Z',
  };
  const merge = (wp: object = {}, extra: object = {}) =>
    request(app())
      .post('/artifacts/jsonld/merge')
      .send({ domainId: D1, reportId: R1, wp, ...extra });

  beforeEach(() => {
    vi.resetAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = null;
    mockGetDomain.mockImplementation(async (id: string) =>
      id === D1 ? { id, userId: 'user-1', hostname: 'example.com' } : undefined,
    );
    mockGetReport.mockResolvedValue(reportRow());
  });

  it('fills fields from WordPress and returns JSON, not HTML', async () => {
    const res = await merge(wpFull);
    expect(res.status).toBe(200);
    expect(typeof res.body.data.node).toBe('object');
    expect(Array.isArray(res.body.data.node)).toBe(false);
    expect(res.body.data.node.headline).toBe('Fix a tap');
    expect(res.body.data.node.author).toBe('Ana');
    expect(res.body.data.node.datePublished).toBe('2026-09-01T10:00:00Z');
    expect(JSON.stringify(res.body)).not.toContain('<script');
  });

  it('says which markup the page already has', async () => {
    mockGetReport.mockResolvedValue(
      reportRow({
        pageType: 'Article',
        schemaTypes: ['Article', 'BreadcrumbList'],
        missingProps: ['image'],
      }),
    );
    const res = await merge(wpFull);
    expect(res.status).toBe(200);
    expect(res.body.data.existing.types).toContain('Article');
    expect(res.body.data.existing).toEqual({
      types: ['Article', 'BreadcrumbList'],
      missingProps: ['image'],
    });
  });

  it('answers existing null when the report has no structured-data measurement', async () => {
    const res = await merge(wpFull);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('existing', null);
  });

  it('keeps a measured value over the WordPress one', async () => {
    mockGetReport.mockResolvedValue(reportRow({ h1: 'Measured title' }));
    const res = await merge({ title: 'WP title' });
    expect(res.body.data.node.headline).toBe('Measured title');
  });

  it('does not add fields the schema type does not use', async () => {
    mockGetReport.mockResolvedValue(reportRow({ pageType: 'Organization' }));
    const res = await merge(wpFull);
    expect(res.body.data.node.headline).toBeUndefined();
    expect(res.body.data.node.author).toBeUndefined();
  });

  it('returns text exactly as sent, as an object with no HTML wrapper', async () => {
    const title = 'Using <script>alert(1)</script> tags';
    const res = await merge({ title });
    expect(res.body.data.node.headline).toBe(title);
    expect(typeof res.body.data.node).toBe('object');
    expect(JSON.stringify(res.body.data)).not.toContain('type="application/ld+json"');
  });

  it('rejects a date without an offset', async () => {
    expect((await merge({ datePublished: '2026-09-01T10:00:00' })).status).toBe(400);
  });

  it('answers the same 404 for a missing, foreign and other-host report', async () => {
    mockGetReport.mockResolvedValue(null);
    const missing = await merge();
    mockGetReport.mockResolvedValue(reportRow({ userId: 'user-2' }));
    const foreign = await merge();
    mockGetReport.mockResolvedValue(reportRow({ url: 'https://other.com/' }));
    const otherHost = await merge();
    for (const r of [missing, foreign, otherHost]) {
      expect(r.status).toBe(404);
      expect(r.body.error.message).toBe('Report not found');
    }
    expect(strip(foreign.body)).toEqual(strip(missing.body));
    expect(strip(otherHost.body)).toEqual(strip(missing.body));
  });

  it('works for a bound credential on its own domain, refuses another', async () => {
    credential.domainId = D1;
    expect((await merge()).status).toBe(200);
    credential.domainId = D2;
    const res = await merge();
    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('Domain not found');
    expect(mockGetReport).toHaveBeenCalledTimes(1);
  });

  it('refuses Free before loading the report', async () => {
    apiUser.plan = 'free';
    expect((await merge()).status).toBe(402);
    expect(mockGetReport).not.toHaveBeenCalled();
  });
});

describe('merge rate limit', () => {
  const llmsBody = {
    domainId: D1,
    base: { mode: 'virtual', content: null },
    site: { name: 'Example', tagline: 'x', pages: [] },
  };
  const llmsPost = () => request(app()).post('/artifacts/llms_txt/merge').send(llmsBody);

  beforeEach(() => {
    vi.resetAllMocks();
    apiUser.plan = 'pro';
    credential.domainId = null;
    mockGetDomain.mockImplementation(async (id: string) =>
      id === D1 ? { id, userId: 'user-1', hostname: 'example.com' } : undefined,
    );
    mockFetchRobots.mockResolvedValue({ kind: 'ok', body: BASE });
    mockGenerate.mockImplementation(real.generate);
    mockGuard.mockImplementation(real.guard);
  });

  it('answers 429 with Retry-After on the 31st call, shared across the three kinds', async () => {
    for (let i = 0; i < 10; i++) expect((await post(body())).status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await llmsPost()).status).toBe(200);
    const res = await post(body());
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.body.error.details.retryAfterSeconds).toBe(Number(res.headers['retry-after']));
    expect((await llmsPost()).status).toBe(429);
    const jsonld = await request(app())
      .post('/artifacts/jsonld/merge')
      .send({ domainId: D1, reportId: D2, wp: {} });
    expect(jsonld.status).toBe(429);
  });

  it('does not spend budget on a Free call or a malformed call', async () => {
    apiUser.plan = 'free';
    for (let i = 0; i < 40; i++) expect((await llmsPost()).status).toBe(402);
    apiUser.plan = 'pro';
    for (let i = 0; i < 40; i++) {
      expect((await request(app()).post('/artifacts/llms_txt/merge').send({})).status).toBe(400);
    }
    for (let i = 0; i < 30; i++) expect((await llmsPost()).status).toBe(200);
    expect((await llmsPost()).status).toBe(429);
  });
});
