import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import {
  generateRequestId,
  apiResponse,
  apiError,
  API_ERROR_CODES,
  zodIssueDetails,
  creditHeaderValues,
} from '../utils/apiResponse';

function createMockRes() {
  const res: any = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
    getHeader: vi.fn(),
  };
  return res;
}

describe('generateRequestId', () => {
  it('should return a string starting with req_', () => {
    const id = generateRequestId();
    expect(id).toMatch(/^req_[a-f0-9]{20}$/);
  });

  it('should generate unique IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateRequestId()));
    expect(ids.size).toBe(100);
  });
});

describe('apiResponse', () => {
  it('should send data in envelope format with meta', () => {
    const res = createMockRes();
    apiResponse(res, 200, { foo: 'bar' });

    expect(res.status).toHaveBeenCalledWith(200);
    const body = res.json.mock.calls[0][0];
    expect(body.data).toEqual({ foo: 'bar' });
    expect(body.meta).toBeDefined();
    expect(body.meta.requestId).toMatch(/^req_/);
    expect(body.meta.timestamp).toBeDefined();
    expect(body.error).toBeUndefined();
  });

  it('should include error in envelope when provided', () => {
    const res = createMockRes();
    apiResponse(res, 400, undefined, { code: 'BAD_REQUEST', message: 'Invalid' });

    const body = res.json.mock.calls[0][0];
    expect(body.error).toEqual({ code: 'BAD_REQUEST', message: 'Invalid' });
    expect(body.data).toBeUndefined();
  });

  it('should use existing requestId from response if set', () => {
    const res = createMockRes();
    (res as any).__requestId = 'req_existing12345';
    apiResponse(res, 200, {});

    const body = res.json.mock.calls[0][0];
    expect(body.meta.requestId).toBe('req_existing12345');
  });
});

describe('apiError', () => {
  it('should send error envelope with correct status code', () => {
    const res = createMockRes();
    apiError(res, 404, 'NOT_FOUND', 'Resource not found');

    expect(res.status).toHaveBeenCalledWith(404);
    const body = res.json.mock.calls[0][0];
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message).toBe('Resource not found');
  });

  it('should include details when provided', () => {
    const res = createMockRes();
    apiError(res, 422, 'VALIDATION_ERROR', 'Invalid input', { field: 'url', reason: 'required' });

    const body = res.json.mock.calls[0][0];
    expect(body.error.details).toEqual({ field: 'url', reason: 'required' });
  });

  it('should not include data field', () => {
    const res = createMockRes();
    apiError(res, 500, 'INTERNAL_ERROR', 'Something broke');

    const body = res.json.mock.calls[0][0];
    expect(body.data).toBeUndefined();
  });
});

describe('API_ERROR_CODES', () => {
  it('should contain all expected error codes', () => {
    expect(API_ERROR_CODES.INVALID_URL).toBe('INVALID_URL');
    expect(API_ERROR_CODES.INVALID_SCOPE).toBe('INVALID_SCOPE');
    expect(API_ERROR_CODES.INVALID_ID).toBe('INVALID_ID');
    expect(API_ERROR_CODES.INVALID_FILTER).toBe('INVALID_FILTER');
    expect(API_ERROR_CODES.VALIDATION_ERROR).toBe('VALIDATION_ERROR');
    expect(API_ERROR_CODES.UNAUTHORIZED).toBe('UNAUTHORIZED');
    expect(API_ERROR_CODES.CREDITS_EXHAUSTED).toBe('CREDITS_EXHAUSTED');
    expect(API_ERROR_CODES.FORBIDDEN).toBe('FORBIDDEN');
    expect(API_ERROR_CODES.NOT_FOUND).toBe('NOT_FOUND');
    expect(API_ERROR_CODES.NOT_CANCELLABLE).toBe('NOT_CANCELLABLE');
    expect(API_ERROR_CODES.RATE_LIMITED).toBe('RATE_LIMITED');
    expect(API_ERROR_CODES.INTERNAL_ERROR).toBe('INTERNAL_ERROR');
    expect(API_ERROR_CODES.ANALYSIS_FAILED).toBe('ANALYSIS_FAILED');
  });

  it('should use RATE_LIMITED not TOO_MANY_REQUESTS', () => {
    // Verify the canonical code for 429 is RATE_LIMITED everywhere
    expect(API_ERROR_CODES).not.toHaveProperty('TOO_MANY_REQUESTS');
    expect(API_ERROR_CODES.RATE_LIMITED).toBe('RATE_LIMITED');
  });
});

describe('zodIssueDetails', () => {
  it('maps every issue with dotted field paths', () => {
    const schema = z.object({
      url: z.string().min(1),
      options: z.object({ waitForCompletion: z.boolean() }),
    });
    const parsed = schema.safeParse({ url: '', options: { waitForCompletion: 'yes' } });
    if (parsed.success) throw new Error('expected failure');

    const details = zodIssueDetails(parsed.error);

    expect(details.issues).toHaveLength(2);
    const fields = details.issues.map((i) => i.field);
    expect(fields).toContain('url');
    expect(fields).toContain('options.waitForCompletion');
    for (const issue of details.issues) {
      expect(issue.message).toBeTruthy();
      expect(issue.code).toBeTruthy();
    }
  });

  it('labels root-level issues as (root)', () => {
    const parsed = z.object({ a: z.string() }).safeParse('not-an-object');
    if (parsed.success) throw new Error('expected failure');
    expect(zodIssueDetails(parsed.error).issues[0].field).toBe('(root)');
  });
});

describe('creditHeaderValues', () => {
  it('returns limit and remaining, counting the current request', () => {
    expect(creditHeaderValues(10, 25)).toEqual({
      'X-Credits-Limit': '25',
      'X-Credits-Remaining': '14', // 25 - 10 - 1 (this request)
    });
  });

  it('clamps remaining at zero', () => {
    expect(creditHeaderValues(25, 25)!['X-Credits-Remaining']).toBe('0');
  });

  it('returns null for unlimited plans', () => {
    expect(creditHeaderValues(10, null)).toBeNull();
  });
});
