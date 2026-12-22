import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { withOwnerAccount, withMemberAccount } from './helpers/fakeAccount';

/**
 * Creating a one-site API key. The route must refuse a site the user does not
 * own with a plain 404, force the WordPress scopes, and hand the domain id to
 * generateApiKey - the binding itself is pinned in apiKeyService.bound.test.ts.
 */

const { mockGenerate, mockGetDomain } = vi.hoisted(() => ({
  mockGenerate: vi.fn(),
  mockGetDomain: vi.fn(),
}));

vi.mock('../db', () => ({ db: {} }));
vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    const owner = req.headers['x-test-member-of'];
    if (owner) withMemberAccount(req, { id: 'member-1' }, { id: owner });
    else withOwnerAccount(req, { id: 'user-1' });
    next();
  },
}));
vi.mock('../services/apiKeyService', () => ({
  generateApiKey: mockGenerate,
  listApiKeys: vi.fn(),
  revokeApiKey: vi.fn(),
  deleteApiKey: vi.fn(),
  rotateApiKey: vi.fn(),
}));
vi.mock('../services/domainService', () => ({ getDomain: mockGetDomain }));

const SITE = '11111111-1111-4111-8111-111111111111';

const created = (over: Record<string, unknown> = {}) => ({
  id: 'key-1',
  plaintextKey: 'gr_live_x',
  keyPrefix: 'gr_live_abcd',
  name: 'My site',
  scopes: ['analyze'],
  createdAt: new Date('2026-10-09T00:00:00.000Z'),
  ...over,
});

async function app() {
  const { default: router } = await import('../routes/apiKeys');
  const server = express();
  server.use(express.json());
  server.use('/api/keys', router);
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGenerate.mockResolvedValue(created());
  mockGetDomain.mockResolvedValue({
    id: SITE,
    userId: 'user-1',
    hostname: 'example.com',
    archivedAt: null,
  });
});

describe('POST /api/keys', () => {
  it('creates an ordinary key with no site binding', async () => {
    const res = await request(await app())
      .post('/api/keys')
      .send({ name: 'CI', scopes: ['analyze'] });
    expect(res.status).toBe(201);
    expect(mockGenerate).toHaveBeenCalledWith('user-1', 'CI', ['analyze'], undefined);
    expect(mockGetDomain).not.toHaveBeenCalled();
  });

  it('stores a member key on the member and checks the bound site against the owner', async () => {
    mockGetDomain.mockResolvedValue({
      id: SITE,
      userId: 'owner-1',
      hostname: 'example.com',
      archivedAt: null,
    });
    const res = await request(await app())
      .post('/api/keys')
      .set('x-test-member-of', 'owner-1')
      .send({ name: 'Member key', scopes: ['analyze'], domainId: SITE });
    expect(res.status).toBe(201);
    expect(mockGenerate.mock.calls[0][0]).toBe('member-1');
    expect(mockGenerate.mock.calls[0][3]).toBe(SITE);
  });

  it('binds a key to one site and forces the WordPress scopes', async () => {
    const { WORDPRESS_SCOPES } = await import('../services/oauth/wordpressClient');
    const res = await request(await app())
      .post('/api/keys')
      // The caller asks for a wider grant; the bound key must not get it.
      .send({ name: 'My site', domainId: SITE, scopes: ['analyze', 'site:analyze'] });
    expect(res.status).toBe(201);
    expect(mockGenerate).toHaveBeenCalledWith('user-1', 'My site', [...WORDPRESS_SCOPES], SITE);
    expect(res.body.domainId).toBe(SITE);
  });

  it("answers 404 for another user's site", async () => {
    mockGetDomain.mockResolvedValue({
      id: SITE,
      userId: 'someone-else',
      hostname: 'example.com',
      archivedAt: null,
    });
    const res = await request(await app())
      .post('/api/keys')
      .send({ name: 'x', domainId: SITE });
    expect(res.status).toBe(404);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('answers 404 for a site that does not exist', async () => {
    mockGetDomain.mockResolvedValue(null);
    const res = await request(await app())
      .post('/api/keys')
      .send({ name: 'x', domainId: SITE });
    expect(res.status).toBe(404);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('answers 404 for an archived site', async () => {
    mockGetDomain.mockResolvedValue({
      id: SITE,
      userId: 'user-1',
      hostname: 'example.com',
      archivedAt: new Date(),
    });
    const res = await request(await app())
      .post('/api/keys')
      .send({ name: 'x', domainId: SITE });
    expect(res.status).toBe(404);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('rejects a domainId that is not a UUID', async () => {
    const res = await request(await app())
      .post('/api/keys')
      .send({ name: 'x', domainId: 'nope' });
    expect(res.status).toBe(400);
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});
