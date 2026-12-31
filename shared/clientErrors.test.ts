import { describe, it, expect } from 'vitest';
import { clientErrorPath, clientErrorSchema, scrubClientErrorText } from './clientErrors';

describe('scrubClientErrorText', () => {
  it('drops query strings and fragments from URLs', () => {
    expect(scrubClientErrorText('at https://genready.ai/reset?token=abc#t (x.js:1)')).toBe(
      'at https://genready.ai/reset (x.js:1)',
    );
  });

  it('redacts email addresses and long numbers', () => {
    expect(scrubClientErrorText('user a.b@c.io card 4111111111111111')).toBe(
      'user [email] card [number]',
    );
  });

  it('keeps ordinary message text', () => {
    expect(scrubClientErrorText("Cannot read properties of undefined (reading 'id')")).toBe(
      "Cannot read properties of undefined (reading 'id')",
    );
  });
});

describe('clientErrorPath', () => {
  it('keeps only the path', () => {
    expect(clientErrorPath('/report/1?x=1#y')).toBe('/report/1');
    expect(clientErrorPath('')).toBe('/');
  });
});

// Security audit run-3 batch 2: the report comes in before login with up to
// 100 KB, and the email pattern restarted at every character (8 s).
describe('scrubClientErrorText cost', () => {
  it.each(['a', '1.', 'a@'])('is linear on %j repeated', (seed) => {
    const start = performance.now();
    scrubClientErrorText(seed.repeat(100_000 / seed.length));
    expect(performance.now() - start).toBeLessThan(200);
  });

  it('still takes out an address inside other text', () => {
    expect(scrubClientErrorText('failed for jane.doe@example.com, retry')).toBe(
      'failed for [email], retry',
    );
  });
});

describe('invite tokens', () => {
  const TOKEN = 'Zk3-_aB9'.repeat(5) + 'xyz';

  it('keeps an invite token out of the path, the message and the stack', () => {
    const parsed = clientErrorSchema.parse({
      kind: 'error',
      message: `Failed to fetch /api/ee/invites/${TOKEN}/signup`,
      stack: `at https://genready.ai/invite/${TOKEN}`,
      path: `/invite/${TOKEN}`,
    });
    expect(parsed.path).toBe('/invite/:token');
    expect(parsed.message).toBe('Failed to fetch /api/ee/invites/:token/signup');
    expect(parsed.stack).toBe('at https://genready.ai/invite/:token');
  });
});

describe('the script of a report', () => {
  const entryOf = (entry: unknown) =>
    clientErrorSchema.parse({ kind: 'error', message: 'x', path: '/', entry }).entry;

  it('keeps the file name of a build', () => {
    expect(entryOf('index-ToZmmjCi.js')).toBe('index-ToZmmjCi.js');
  });

  it.each([undefined, 7, '', 'a/b.js', 'a b', 'x'.repeat(61)])(
    'drops %j, not the report',
    (entry) => {
      expect(entryOf(entry)).toBeUndefined();
    },
  );
});

// The report comes in before login, with up to 100 KB.
describe('clientErrorSchema cost', () => {
  it.each(['http://', 'a@', 'x '])('is small on %j repeated', (seed) => {
    const text = seed.repeat(100_000 / seed.length);
    const start = performance.now();
    clientErrorSchema.parse({ kind: 'error', message: text, stack: text, path: '/' });
    expect(performance.now() - start).toBeLessThan(200);
  });
});
