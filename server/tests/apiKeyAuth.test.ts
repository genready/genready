import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Response, NextFunction } from 'express';

// Mock dependencies
vi.mock('../services/apiKeyService', () => ({
  validateApiKey: vi.fn(),
}));

const { mockValidateAccessToken } = vi.hoisted(() => ({ mockValidateAccessToken: vi.fn() }));
vi.mock('../services/oauth/tokens', () => ({
  validateAccessToken: mockValidateAccessToken,
  touchToken: vi.fn(),
}));

vi.mock('../storage', () => ({
  storage: {
    getUser: vi.fn(),
  },
}));

vi.mock('../middleware/securityMiddleware', () => ({
  getClientIp: vi.fn(() => '203.0.113.1'),
}));

vi.mock('../db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn().mockResolvedValue([]),
        })),
      })),
    })),
    execute: vi.fn().mockResolvedValue({ rows: [] }),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn().mockResolvedValue([]),
      })),
    })),
  },
}));

vi.mock('@shared/schemas/security', () => ({
  ipBlocks: {
    ipAddress: 'ip_address',
    blockedUntil: 'blocked_until',
    isBlocked: 'is_blocked',
    violationCount: 'violation_count',
  },
}));

import {
  apiKeyAuth,
  requireScope,
  type ApiKeyAuthenticatedRequest,
} from '../middleware/apiKeyAuth';
import { validateApiKey } from '../services/apiKeyService';
import { storage } from '../storage';
import { getClientIp } from '../middleware/securityMiddleware';
import { db } from '../db';
import { PgDialect } from 'drizzle-orm/pg-core';

const mockedValidateApiKey = vi.mocked(validateApiKey);
const mockedGetUser = vi.mocked(storage.getUser);

function createMockReq(headers: Record<string, string> = {}): ApiKeyAuthenticatedRequest {
  return {
    headers,
    // Express always sets these. The account gate reads them.
    method: 'GET',
    originalUrl: '/api/v1/domains',
    ip: '203.0.113.1',
    socket: { remoteAddress: '203.0.113.1' },
  } as any;
}

function createMockRes(): Response {
  const res: any = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
    getHeader: vi.fn(),
  };
  return res;
}

// The middleware counts failed attempts per IP in a module-level map, and
// locks an IP out after 5. With one IP for every test, failures from earlier
// tests locked out later ones, so the file passed only in its written order.
// Each test gets its own documentation-range IP.
let ipCount = 0;

describe('apiKeyAuth middleware', () => {
  let next: NextFunction;

  beforeEach(() => {
    next = vi.fn();
    vi.clearAllMocks();
    ipCount += 1;
    vi.mocked(getClientIp).mockReturnValue(`198.51.100.${ipCount}`);
    mockValidateAccessToken.mockReset();
    mockValidateAccessToken.mockResolvedValue({ ok: false, reason: 'unknown' });
  });

  it('should reject requests without Authorization header', async () => {
    const req = createMockReq();
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('should reject Authorization header without Bearer prefix', async () => {
    const req = createMockReq({ authorization: 'Basic abc123' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('should reject invalid API key format (no gr_ prefix)', async () => {
    const req = createMockReq({ authorization: 'Bearer invalid_key_format' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('should reject when validateApiKey returns null (invalid/expired key)', async () => {
    mockedValidateApiKey.mockResolvedValue(null as any);

    const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('should reject when user not found', async () => {
    mockedValidateApiKey.mockResolvedValue({
      id: 'key1',
      userId: 999,
      scopes: ['analyze'],
    } as any);
    mockedGetUser.mockResolvedValue(null as any);

    const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('should pass valid API key and attach user to request', async () => {
    const mockUser = { id: 1, email: 'test@example.com', username: 'testuser' };
    const mockKey = { id: 'key1', userId: 1, scopes: ['analyze', 'report:read'] };

    mockedValidateApiKey.mockResolvedValue(mockKey as any);
    mockedGetUser.mockResolvedValue(mockUser as any);

    const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toEqual(mockUser);
    expect(req.apiKey).toEqual(mockKey);
  });

  // Security audit run-3 (low): ip_blocks is shared with the admin's
  // site-wide ban. One failed key wrote is_blocked = false over a permanent
  // ban, and a later valid key cleared any row for the IP.
  it('never lowers a block another control set', async () => {
    const sqlOf = (call: unknown[]) => new PgDialect().sqlToQuery(call[0] as any).sql;
    mockedValidateApiKey.mockResolvedValue(null as any);
    await apiKeyAuth(createMockReq({ authorization: 'Bearer gr_live_bad' }), createMockRes(), next);
    const upsert = sqlOf(vi.mocked(db.execute).mock.calls.at(-1)!);
    expect(upsert).toContain('is_blocked = ip_blocks.is_blocked OR');
    expect(upsert).toMatch(
      /blocked_until = CASE WHEN ip_blocks\.is_blocked AND ip_blocks\.blocked_until IS NULL THEN NULL/,
    );

    mockedValidateApiKey.mockResolvedValue({ id: 'key1', userId: 1, scopes: [] } as any);
    mockedGetUser.mockResolvedValue({ id: 1 } as any);
    await apiKeyAuth(createMockReq({ authorization: 'Bearer gr_live_ok' }), createMockRes(), next);
    const clear = sqlOf(vi.mocked(db.execute).mock.calls.at(-1)!);
    expect(clear).toContain('UPDATE ip_blocks');
    expect(clear).toContain("(is_blocked = false OR blocked_reason = 'API key brute force')");
  });

  it('passes the bound domain of an OAuth token through to the request', async () => {
    mockValidateAccessToken.mockResolvedValue({
      ok: true,
      scopes: ['report:read'],
      token: {
        id: 't1',
        userId: 'u1',
        clientId: 'https://wp.example/wp-json/genready/v1/client',
        domainId: 'd1',
      },
    });
    mockedGetUser.mockResolvedValue({ id: 'u1', plan: 'pro' } as any);
    const req = createMockReq({ authorization: 'Bearer opaque-token' });

    await apiKeyAuth(req, createMockRes(), next);

    expect(req.apiKey?.domainId).toBe('d1');
    expect(next).toHaveBeenCalled();
  });

  it('gives an OAuth token with no bound domain a null domain', async () => {
    mockValidateAccessToken.mockResolvedValue({
      ok: true,
      scopes: [],
      token: { id: 't2', userId: 'u1', clientId: 'c', domainId: null },
    });
    mockedGetUser.mockResolvedValue({ id: 'u1' } as any);
    const req = createMockReq({ authorization: 'Bearer opaque-token' });

    await apiKeyAuth(req, createMockRes(), next);

    expect(req.apiKey?.domainId).toBeNull();
  });

  it('gives an unbound API key a null domain', async () => {
    mockedValidateApiKey.mockResolvedValue({
      id: 'k1',
      userId: 'u1',
      scopes: [],
      name: 'x',
      domainId: null,
    });
    mockedGetUser.mockResolvedValue({ id: 'u1' } as any);
    const req = createMockReq({ authorization: 'Bearer gr_live_abc' });

    await apiKeyAuth(req, createMockRes(), next);

    expect(req.apiKey?.domainId).toBeNull();
  });

  it('rejects gr_test_ prefix keys (test mode not implemented)', async () => {
    const req = createMockReq({ authorization: 'Bearer gr_test_test1234567890' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('should return 500 on unexpected errors', async () => {
    mockedValidateApiKey.mockRejectedValue(new Error('DB connection failed'));

    const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(next).not.toHaveBeenCalled();
  });

  it('should use RATE_LIMITED error code for 429 responses', async () => {
    // Send MAX_FAILURES (5) failed attempts to trigger block
    for (let i = 0; i < 5; i++) {
      mockedValidateApiKey.mockResolvedValue(null as any);
      const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
      const res = createMockRes();
      await apiKeyAuth(req, res, next);
    }

    // Next attempt should be blocked
    const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
    const res = createMockRes();
    await apiKeyAuth(req, res, next);

    expect(res.status).toHaveBeenCalledWith(429);
    const body = (res.json as any).mock.calls[0][0];
    expect(body.error.code).toBe('RATE_LIMITED');
  });

  it('should set Retry-After header on brute-force block', async () => {
    // Trigger block
    for (let i = 0; i < 5; i++) {
      mockedValidateApiKey.mockResolvedValue(null as any);
      const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
      const res = createMockRes();
      await apiKeyAuth(req, res, next);
    }

    const req = createMockReq({ authorization: 'Bearer gr_live_test1234567890' });
    const res = createMockRes();
    await apiKeyAuth(req, res, next);

    expect(res.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
    const retryAfter = parseInt(
      (res.setHeader as any).mock.calls.find((c: any) => c[0] === 'Retry-After')?.[1],
    );
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(900);
  });

  // Security audit run-2: getClientIp returns 'unknown' for every loopback
  // request, and the hosted MCP server calls /api/v1 over loopback for every
  // user. Counting failures under 'unknown' let one user's 5 bad calls lock
  // out every API-key MCP user for 15 minutes.
  describe('loopback traffic (getClientIp = unknown)', () => {
    beforeEach(() => {
      vi.mocked(getClientIp).mockReturnValue('unknown');
    });

    it('does not lock out another user after 5 failed loopback attempts', async () => {
      mockedValidateApiKey.mockResolvedValue(null as any);
      for (let i = 0; i < 6; i++) {
        const res = createMockRes();
        await apiKeyAuth(
          createMockReq({ authorization: 'Bearer gr_live_revoked_attacker' }),
          res,
          next,
        );
        expect(res.status).toHaveBeenCalledWith(401);
      }

      mockedValidateApiKey.mockResolvedValue({ id: 'k-v', userId: 'u-v', scopes: [] } as any);
      mockedGetUser.mockResolvedValue({ id: 'u-v' } as any);
      const victimRes = createMockRes();
      const victimNext = vi.fn();
      await apiKeyAuth(
        createMockReq({ authorization: 'Bearer gr_live_valid_victim' }),
        victimRes,
        victimNext,
      );

      expect(victimRes.status).not.toHaveBeenCalledWith(429);
      expect(victimNext).toHaveBeenCalled();
    });

    it('does not write a block row for the shared loopback sentinel', async () => {
      mockedValidateApiKey.mockResolvedValue(null as any);
      for (let i = 0; i < 5; i++) {
        const res = createMockRes();
        await apiKeyAuth(
          createMockReq({ authorization: 'Bearer gr_live_revoked_attacker' }),
          res,
          next,
        );
        expect(res.status).toHaveBeenCalledWith(401);
      }
      expect(vi.mocked(db.execute)).not.toHaveBeenCalled();
    });

    it('still locks out a real client IP after 5 failures', async () => {
      vi.mocked(getClientIp).mockReturnValue(`198.51.100.${ipCount}`);
      mockedValidateApiKey.mockResolvedValue(null as any);
      for (let i = 0; i < 5; i++) {
        await apiKeyAuth(
          createMockReq({ authorization: 'Bearer gr_live_guess' }),
          createMockRes(),
          next,
        );
      }
      const res = createMockRes();
      await apiKeyAuth(createMockReq({ authorization: 'Bearer gr_live_guess' }), res, next);
      expect(res.status).toHaveBeenCalledWith(429);
    });
  });
});

describe('requireScope middleware', () => {
  let next: NextFunction;

  beforeEach(() => {
    next = vi.fn();
  });

  it('should reject if no apiKey on request', () => {
    const req = createMockReq() as ApiKeyAuthenticatedRequest;
    const res = createMockRes();

    requireScope('analyze')(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('should reject if scope is missing', () => {
    const req = createMockReq() as ApiKeyAuthenticatedRequest;
    req.apiKey = { id: 'key1', userId: 1, scopes: ['report:read'] } as any;
    const res = createMockRes();

    requireScope('analyze')(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('should pass if scope is present', () => {
    const req = createMockReq() as ApiKeyAuthenticatedRequest;
    req.apiKey = { id: 'key1', userId: 1, scopes: ['analyze', 'report:read'] } as any;
    const res = createMockRes();

    requireScope('analyze')(req, res, next);

    expect(next).toHaveBeenCalled();
  });
});
