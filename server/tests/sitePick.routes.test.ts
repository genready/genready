import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { withMemberAccount, withOwnerAccount } from './helpers/fakeAccount';

const { mockAuth, mockApplySiteLimit, mockSaveSitePick, mockListLiveSiteIds } = vi.hoisted(() => ({
  mockAuth: vi.fn((_req: any, _res: any, next: any) => next()),
  mockApplySiteLimit: vi.fn(),
  mockSaveSitePick: vi.fn(),
  mockListLiveSiteIds: vi.fn(),
}));

vi.mock('../auth', () => ({ authenticateToken: mockAuth }));
// ee/account reads storage only to resolve a team member; these tests never do.
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/siteLimit', () => ({
  applySiteLimit: mockApplySiteLimit,
  saveSitePick: mockSaveSitePick,
  listLiveSiteIds: mockListLiveSiteIds,
}));

vi.mock('../services/usageService', () => ({
  resolveEffectivePlan: (plan?: string | null, role?: string) =>
    role === 'admin' ? 'internal' : plan || 'free',
}));

let seq = 0;
function authAs(plan: string, extra: Record<string, unknown> = {}) {
  const user = { id: `pick-user-${++seq}`, plan, role: 'user', trialEndsAt: null, ...extra };
  mockAuth.mockImplementation((req: any, _res: any, next: any) => {
    withOwnerAccount(req, user);
    next();
  });
  return user;
}

const ids = (n: number) =>
  Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`);

async function buildApp() {
  const app = express();
  app.use(express.json());
  const { default: router } = await import('../routes/sitePick');
  app.use('/api/sites', router);
  return app;
}

describe('POST /api/sites/pick', () => {
  let app: express.Express;

  beforeEach(async () => {
    vi.clearAllMocks();
    mockApplySiteLimit.mockResolvedValue({ paused: [ids(5)[4]], resumed: [ids(5)[0]] });
    mockSaveSitePick.mockResolvedValue(undefined);
    mockListLiveSiteIds.mockResolvedValue(ids(5));
    app = await buildApp();
  });

  it('answers a team member with 403 OWNER_ONLY and saves no pick', async () => {
    mockAuth.mockImplementation((req: any, _res: any, next: any) => {
      withMemberAccount(
        req,
        { id: 'pick-member', plan: 'free', role: 'user' },
        { id: 'pick-owner', plan: 'agency', role: 'user' },
      );
      next();
    });

    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: ids(3) });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
    expect(mockSaveSitePick).not.toHaveBeenCalled();
    expect(mockApplySiteLimit).not.toHaveBeenCalled();
  });

  it('swaps paused and active sites', async () => {
    const user = authAs('pro3');

    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: ids(3) });

    expect(res.status).toBe(200);
    expect(mockSaveSitePick).toHaveBeenCalledWith(user.id, ids(3));
    expect(mockApplySiteLimit).toHaveBeenCalledWith(user.id);
    expect(res.body).toEqual({ paused: [ids(5)[4]], resumed: [ids(5)[0]] });
    expect(mockSaveSitePick.mock.invocationCallOrder[0]).toBeLessThan(
      mockApplySiteLimit.mock.invocationCallOrder[0],
    );
  });

  it('refuses more sites than the plan has', async () => {
    authAs('pro3');

    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: ids(4) });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_PICK');
    expect(mockSaveSitePick).not.toHaveBeenCalled();
    expect(mockApplySiteLimit).not.toHaveBeenCalled();
  });

  it('refuses a site of another account', async () => {
    authAs('pro3');

    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: [ids(5)[0], '00000000-0000-4000-8000-0000000000ff'] });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_PICK');
    expect(mockSaveSitePick).not.toHaveBeenCalled();
  });

  it('refuses a duplicate site', async () => {
    authAs('pro3');

    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: [ids(5)[0], ids(5)[0]] });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_PICK');
  });

  it('refuses a body that is not a list of IDs', async () => {
    authAs('pro3');

    const res = await request(app).post('/api/sites/pick').send({ keepDomainIds: 'x' });

    expect(res.status).toBe(400);
  });

  it('answers 401 without a user', async () => {
    mockAuth.mockImplementation((_req: any, res: any) =>
      res.status(401).json({ error: 'Not authenticated' }),
    );

    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: ids(1) });

    expect(res.status).toBe(401);
  });

  it('allows 30 picks an hour for an account, then answers 429', async () => {
    authAs('pro3');

    for (let i = 0; i < 30; i++) {
      const ok = await request(app)
        .post('/api/sites/pick')
        .send({ keepDomainIds: ids(1) });
      expect(ok.status).toBe(200);
    }
    const res = await request(app)
      .post('/api/sites/pick')
      .send({ keepDomainIds: ids(1) });

    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
  });
});
