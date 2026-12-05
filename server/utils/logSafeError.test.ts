import { describe, it, expect } from 'vitest';
import { errorKind, errorText, scrubEmails } from './logSafeError';

describe('scrubEmails', () => {
  it('takes out every email address', () => {
    expect(scrubEmails('params: Owner@Example.com,x,a.b+c@d.co')).toBe('params: [email],x,[email]');
  });
});

describe('errorText', () => {
  it('gives the message without the email', () => {
    expect(errorText(new Error('Resend API error (422): to owner@example.com'))).toBe(
      'Resend API error (422): to [email]',
    );
    expect(errorText('owner@example.com failed')).toBe('[email] failed');
  });
});

describe('errorKind', () => {
  it('gives the name and the code of the cause, never the message', () => {
    const cause = Object.assign(new Error('dup'), { code: '23505' });
    const error = Object.assign(new Error('params: owner@example.com'), {
      name: 'DrizzleQueryError',
      cause,
    });
    expect(errorKind(error)).toBe('DrizzleQueryError (23505)');
  });

  it('gives the own code, or the name alone', () => {
    expect(errorKind(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(
      'Error (ECONNRESET)',
    );
    expect(errorKind(new TypeError('owner@example.com'))).toBe('TypeError');
    expect(errorKind('owner@example.com')).toBe('string');
  });
});

// Security audit run-3 batch 2: database errors can repeat user input, and
// the email pattern restarted at every character (7.7 s on 100 KB).
describe('scrubEmails cost', () => {
  it.each(['a', 'a.', 'a@'])('is linear on %j repeated', (seed) => {
    const start = performance.now();
    scrubEmails(seed.repeat(100_000 / seed.length));
    expect(performance.now() - start).toBeLessThan(200);
  });
});
