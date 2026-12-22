import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { withOwnerAccount, withMemberAccount } from './helpers/fakeAccount';

/**
 * The branding routes write the owner's row. A team member gets the branding
 * fields back and nothing else of the owner: no email, no plan, no consent.
 */

const { mockUpdateUser, mockGetUser } = vi.hoisted(() => ({
  mockUpdateUser: vi.fn(),
  mockGetUser: vi.fn(),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({
  storage: { updateUser: mockUpdateUser, getUser: mockGetUser },
}));
vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    const owner = req.headers['x-test-member-of'];
    if (owner) {
      withMemberAccount(req, { id: 'member-1' }, { id: owner, plan: 'agency25' });
    } else {
      withOwnerAccount(req, { id: 'owner-1', plan: 'agency25' });
    }
    next();
  },
}));
vi.mock('../middleware/securityMiddleware', () => ({ getClientIp: () => '203.0.113.7' }));

const OWNER_ROW = {
  id: 'owner-1',
  email: 'owner@example.com',
  googleId: 'google-owner',
  password: 'hash',
  role: 'user',
  plan: 'agency25',
  trialEndsAt: null,
  sitePick: ['https://example.com'],
  marketingConsentAt: new Date('2026-01-01T00:00:00Z'),
  brandName: 'Acme',
  brandLogo: null,
  brandColor: '#112233',
};

async function app() {
  const { default: router } = await import('../routes/profile');
  const server = express();
  server.use(express.json());
  server.use(router);
  return server;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdateUser.mockResolvedValue(OWNER_ROW);
  mockGetUser.mockResolvedValue({ ...OWNER_ROW, brandLogo: null });
});

describe('POST /api/profile/branding', () => {
  it('writes the owner row and answers a member with the branding fields only', async () => {
    const res = await request(await app())
      .post('/api/profile/branding')
      .set('x-test-member-of', 'owner-1')
      .send({ brandName: 'Acme', brandColor: '#112233' });
    expect(res.status).toBe(200);
    expect(mockUpdateUser).toHaveBeenCalledWith('owner-1', expect.any(Object));
    expect(res.body.user).toEqual({
      brandName: 'Acme',
      brandLogo: null,
      brandColor: '#112233',
    });
    expect(JSON.stringify(res.body)).not.toContain('owner@example.com');
  });

  it('keeps the user key for the owner', async () => {
    const res = await request(await app())
      .post('/api/profile/branding')
      .send({ brandName: 'Acme' });
    expect(res.status).toBe(200);
    expect(res.body.user.brandName).toBe('Acme');
    expect(res.body.user).not.toHaveProperty('email');
  });
});

describe('DELETE /api/profile/brand-logo', () => {
  it('answers a member with the branding fields only', async () => {
    const res = await request(await app())
      .delete('/api/profile/brand-logo')
      .set('x-test-member-of', 'owner-1');
    expect(res.status).toBe(200);
    expect(mockUpdateUser).toHaveBeenCalledWith('owner-1', { brandLogo: null });
    expect(res.body.user).not.toHaveProperty('email');
    expect(res.body.user).not.toHaveProperty('plan');
  });
});
