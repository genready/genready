import { describe, expect, it } from 'vitest';
import { errorFingerprint } from './errorFingerprint';

const of = (message: string, place = '/pricing', kind = 'error') =>
  errorFingerprint(kind, place, message);

describe('errorFingerprint', () => {
  it.each([
    [
      'two builds of one file',
      'Failed to load https://genready.ai/assets/home-DIrwe8TD.js',
      'Failed to load https://genready.ai/assets/home-Bx81kPqZ.js',
    ],
    [
      'a hash with a dash and a style sheet',
      'Unable to preload CSS for /assets/app-shell-D_rw-8TD.css',
      'Unable to preload CSS for /assets/app-shell-Bx81kPqZ.css',
    ],
    [
      'two IDs',
      'No report 3f2b8c1e-9a4d-4b7e-8c21-5d6e7f8a9b0c',
      'No report 11111111-1111-4111-8111-1111111111AA',
    ],
    ['two long numbers', 'Timeout after 30012 ms', 'Timeout after 2999 ms'],
    ['two durations', 'timed out after 532ms', 'timed out after 1.5 s'],
    ['two IP addresses', 'connect ETIMEDOUT 104.18.2.35:443', 'connect ETIMEDOUT 104.18.12.9:443'],
    ['two places in a text', 'in JSON at position 12', 'in JSON at position 431'],
    ['two times', 'no data since 2027-01-09T10:00:00.123Z', 'no data since 2027-02-11T09:30:01Z'],
    ['two IDs that are no UUID', 'No job rep_a8Xk2Lq9', 'No job rep_Zz81kPqZ'],
    ['two hex IDs', 'No job a1b2c3d4e5f6', 'No job 0f9e8d7c6b5a'],
  ])('is the same for %s', (_name, a, b) => {
    expect(of(a)).toBe(of(b));
  });

  it('is the same for two IDs in the place', () => {
    expect(of('x', '/report/3f2b8c1e-9a4d-4b7e-8c21-5d6e7f8a9b0c')).toBe(
      of('x', '/report/11111111-1111-4111-8111-111111111111'),
    );
  });

  it('differs for two React errors, two places, two kinds and two files', () => {
    const base = of('Minified React error #418; visit https://react.dev/errors/418');
    expect(of('Minified React error #423; visit https://react.dev/errors/423')).not.toBe(base);
    expect(of('x', '/pricing')).not.toBe(of('x', '/blog'));
    expect(of('x', '/', 'render')).not.toBe(of('x', '/', 'hydration'));
    expect(of('at /assets/home-DIrwe8TD.js')).not.toBe(of('at /assets/blog-DIrwe8TD.js'));
  });

  it.each([
    ['two status codes', 'Resend API error (429)', 'Resend API error (500)'],
    ['two codes of Node', 'ERR_HTTP2_STREAM_ERROR', 'ERR_HTTP2_INVALID_SESSION'],
    ['two functions', 'getReportById is not a function', 'getDomainById is not a function'],
  ])('differs for %s', (_name, a, b) => {
    expect(of(a)).not.toBe(of(b));
  });

  it('has 160 characters at most, and two long messages with another end differ', () => {
    const query = `Failed query: select ${'"users"."email", '.repeat(40)}`;
    const a = of(`${query} (relation "users" does not exist)`);
    const b = of(`${query} (statement timeout)`);
    expect(a.length).toBeLessThanOrEqual(160);
    expect(a).not.toBe(b);
    expect(of(`${query} (statement timeout)`)).toBe(b);
  });
});
