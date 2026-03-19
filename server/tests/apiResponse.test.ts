import { describe, it, expect, vi } from 'vitest';
import { generateRequestId, apiResponse, apiError } from '../utils/apiResponse';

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
