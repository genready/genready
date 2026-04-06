import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Response, NextFunction } from 'express';

// Mock dependencies
vi.mock('../services/apiKeyService', () => ({
  validateApiKey: vi.fn(),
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

const mockedValidateApiKey = vi.mocked(validateApiKey);
const mockedGetUser = vi.mocked(storage.getUser);

function createMockReq(headers: Record<string, string> = {}): ApiKeyAuthenticatedRequest {
  return {
    headers,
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

describe('apiKeyAuth middleware', () => {
  let next: NextFunction;

  beforeEach(() => {
    next = vi.fn();
    vi.clearAllMocks();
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

  it('should accept gr_test_ prefix keys', async () => {
    const mockUser = { id: 1, email: 'test@example.com' };
    const mockKey = { id: 'key2', userId: 1, scopes: ['analyze'] };

    mockedValidateApiKey.mockResolvedValue(mockKey as any);
    mockedGetUser.mockResolvedValue(mockUser as any);

    const req = createMockReq({ authorization: 'Bearer gr_test_test1234567890' });
    const res = createMockRes();

    await apiKeyAuth(req, res, next);

    expect(next).toHaveBeenCalled();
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
