import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const { mockGetDomain, mockFetchRobots, mockGenerate, mockGuard, real, apiUser, credential } =
  vi.hoisted(() => ({
    real: {} as { generate: (...a: any[]) => any; guard: (...a: any[]) => any },
    mockGetDomain: vi.fn(),
    mockFetchRobots: vi.fn(),
    mockGenerate: vi.fn(),
    mockGuard: vi.fn(),
    apiUser: { id: 'user-1', role: 'user', plan: 'pro' },
    credential: { domainId: null as string | null },
  }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return { normalizeHostname: actual.normalizeHostname, getDomain: mockGetDomain };
});
vi.mock('../services/usageService', () => ({ resolveEffectivePlan: (plan: string) => plan }));
vi.mock('../services/findings/reportArtifacts', () => ({ fetchRobots: mockFetchRobots }));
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
    req.user = apiUser;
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
