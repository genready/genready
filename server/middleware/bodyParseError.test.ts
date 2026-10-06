import { describe, it, expect, vi } from 'vitest';
import { bodyParseErrorHandler } from './bodyParseError';

function run(err: unknown, path: string) {
  const res: any = { locals: {}, status: vi.fn(() => res), json: vi.fn(() => res) };
  const next = vi.fn();
  bodyParseErrorHandler(err as any, { path, headers: {} } as any, res, next);
  return { res, next, body: res.json.mock.calls[0]?.[0] };
}

const parseError = Object.assign(new SyntaxError('Unexpected end of JSON input'), {
  type: 'entity.parse.failed',
  status: 400,
});

// A malformed body on /api/v1 used to answer {"message":"Unexpected end of
// JSON input"}: no envelope, no code, and the parser's own words.
describe('bodyParseErrorHandler', () => {
  it('answers a malformed v1 body in the API envelope with a code', () => {
    const { res, body, next } = run(parseError, '/api/v1/analyze');
    expect(res.status).toHaveBeenCalledWith(400);
    expect(body.error).toEqual({
      code: 'INVALID_JSON',
      message: 'The request body is not valid JSON.',
    });
    expect(body.meta.requestId).toBeDefined();
    expect(JSON.stringify(body)).not.toContain('Unexpected end');
    expect(next).not.toHaveBeenCalled();
  });

  it('answers other routes with a plain message, not the parser text', () => {
    const { res, body } = run(parseError, '/api/domains');
    expect(res.status).toHaveBeenCalledWith(400);
    expect(body).toEqual({ message: 'The request body is not valid JSON.' });
  });

  it('answers a body that is too large with 413', () => {
    const tooLarge = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413,
    });
    const { res, body } = run(tooLarge, '/api/v1/analyze');
    expect(res.status).toHaveBeenCalledWith(413);
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('passes every other error on', () => {
    const other = new Error('boom');
    const { next, res } = run(other, '/api/v1/analyze');
    expect(next).toHaveBeenCalledWith(other);
    expect(res.status).not.toHaveBeenCalled();
  });
});
