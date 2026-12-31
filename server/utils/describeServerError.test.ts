import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { describeServerError } from './describeServerError';

const all = (err: unknown) => {
  const { message, stack = '' } = describeServerError(err);
  return `${message}\n${stack}`;
};
const withCause = (message: string, cause: unknown) => new Error(message, { cause });

describe('describeServerError', () => {
  it('gives the name, the message and the stack lines of an error', () => {
    const { message, stack } = describeServerError(new TypeError('boom'));
    expect(message).toBe('TypeError: boom');
    const lines = stack!.split('\n');
    expect(lines.length).toBeLessThanOrEqual(15);
    for (const line of lines) expect(line).toMatch(/^at /);
    expect(stack).toContain('describeServerError.test.ts:');
  });

  it('keeps no parameter of a failed query, neither in the message nor in the stack', () => {
    const err = new Error('Failed query: select 1\nparams: kris@x.test,tok_123\nat tok_456 line');
    expect(describeServerError(err).message).toBe('Error: Failed query: select 1');
    expect(all(err)).not.toMatch(/kris@x\.test|tok_\d/);
  });

  it('adds the message of the cause, with the same rules', () => {
    const cause = new Error(
      'duplicate key violates "users_email" for kris@x.test\nparams: tok_123',
    );
    const { message } = describeServerError(
      withCause('Failed query: insert\nparams: tok_9', cause),
    );
    expect(message).toBe(
      'Error: Failed query: insert (cause: Error: duplicate key violates "users_email" for [email])',
    );
  });

  it('keeps the cause when the query is long', () => {
    const { message } = describeServerError(
      withCause(`Failed query: ${'x, '.repeat(900)}`, new Error('statement timeout')),
    );
    expect(message.length).toBeLessThanOrEqual(500);
    expect(message).toContain('(cause: Error: statement timeout)');
  });

  // Postgres repeats the value that it cannot read. Class 22 has these errors.
  it('keeps no value that Postgres quotes, and keeps the name of a table', () => {
    const value = Object.assign(new Error('invalid input syntax for type uuid: "tok_1"x"'), {
      code: '22P02',
    });
    expect(describeServerError(withCause('Failed query: select 1', value)).message).toContain(
      'invalid input syntax for type uuid: "…"',
    );
    const table = Object.assign(new Error('relation "app_events" does not exist'), {
      code: '42P01',
    });
    expect(describeServerError(table).message).toContain('relation "app_events"');
  });

  it('keeps no part of a text that is no JSON', () => {
    let err: unknown;
    try {
      JSON.parse('tok_123 of a customer');
    } catch (e) {
      err = e;
    }
    expect(describeServerError(err).message).toMatch(/^SyntaxError: .*is not valid JSON$/);
    expect(all(err)).not.toContain('tok_1');
  });

  it('keeps the package in a stack line', () => {
    const err = new Error('boom');
    err.stack = 'Error: boom\n    at run (file:///app/node_modules/@scope/pack/index.mjs:1:2)';
    expect(describeServerError(err).stack).toBe(
      'at run (file:///app/node_modules/@scope/pack/index.mjs:1:2)',
    );
  });

  it('keeps no address of a scanned site', () => {
    expect(
      describeServerError(new Error('GET https://customer.example/a?b=1 failed')).message,
    ).toBe('Error: GET [address] failed');
    expect(
      describeServerError(
        withCause('fetch failed', new Error('getaddrinfo ENOTFOUND www.customer.example')),
      ).message,
    ).toBe('Error: fetch failed (cause: Error: getaddrinfo ENOTFOUND [address])');
  });

  it.each([
    ['invalid hostname: shop.customer.example/private', 'invalid hostname: [address]'],
    ['Failed to parse URL from customer.example/x?token=1', 'Failed to parse URL from [address]'],
    ['queryA ENOTFOUND customer.example', 'queryA ENOTFOUND [address]'],
    ["Host: www.customer.example. is not in the cert's altnames", 'Host: [address]'],
    ['connect ECONNREFUSED 203.0.113.7:443', 'connect ECONNREFUSED [address]'],
    ['blocked 203.0.113.7', 'blocked [address]'],
    ['scheme and host only, got "customer-site.com/x"', 'scheme and host only, got "[address]"'],
    ['no file /srv/customer-site.com-1.png', 'no file /srv/[address]-1.png'],
    ['connect to postgres://admin:S3cretPw@db:5432/app', 'connect to [address]'],
  ])('keeps no address: %s', (text, expected) => {
    const { message } = describeServerError(new Error(text));
    expect(message.startsWith(`Error: ${expected}`)).toBe(true);
    expect(message).not.toMatch(/customer|203\.0|S3cret/);
  });

  it.each([
    'res.foo is not a function',
    'page.goto: Timeout 30000ms exceeded.',
    "Cannot find module './storage.ts' imported from file:///app/dist/index.js",
    'column users.site_pick does not exist',
    "ENOENT: no such file or directory, open 'dist/index.html'",
  ])('keeps a text about our code: %s', (text) => {
    expect(describeServerError(new Error(text)).message).toBe(`Error: ${text}`);
  });

  it.each([
    'Headers.append: "Bearer tok-abc123secret zz" is an invalid header value.',
    // In two parts, so the secret scan does not take it for a real one.
    `Incorrect API key: ${'sk-proj-'}abc123secret`,
    'The key gr_live_abc123secret is not valid',
    'jwt eyJhbGciOi.abc123secret.sig is malformed',
    'Bad Request Body: {"billing_name":"abc123secret"}',
  ])('keeps no secret and no answer of another service: %s', (text) => {
    expect(describeServerError(new Error(text)).message).not.toContain('abc123secret');
  });

  it('keeps no part of a very long value that Postgres quotes', () => {
    const err = Object.assign(new Error(`invalid input: "${'tok_123 '.repeat(900)}"`), {
      code: '22P02',
    });
    expect(describeServerError(err).message).toBe('Error: invalid input: "…"');
  });

  it('keeps only the places and the codes of a failed check', () => {
    const result = z.object({ url: z.string() }).strict().safeParse({ url: 7, tok_123: 'x' });
    expect(describeServerError(result.error).message).toBe(
      'ZodError: url: invalid_type, unrecognized_keys',
    );
  });

  it('is fast on a hostile text', () => {
    const start = performance.now();
    for (const part of ['a.', 'http://', '"', 'E_', 'ETIMEDOUT ', '1.', 'eyJ.']) {
      describeServerError(new Error(part.repeat(100_000 / part.length)));
    }
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('keeps no token of an invite link and no email address', () => {
    expect(all(new Error('no /api/ee/invites/tok_123/accept for kris@x.test'))).not.toMatch(
      /tok_123|kris@/,
    );
  });

  it('is one line of 500 characters at most', () => {
    const { message } = describeServerError(new Error(`a\n b${'c'.repeat(2000)}`));
    expect(message).toHaveLength(500);
    expect(message).toMatch(/^Error: a bc/);
  });

  // Node gives a refused connection an AggregateError without a message.
  it('names the code of an error without a message', () => {
    const err = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' });
    expect(describeServerError(err).message).toBe('AggregateError: ECONNREFUSED');
  });

  it.each([
    ['only a text for kris@x.test', 'only a text for [email]'],
    [undefined, 'Thrown undefined'],
    [null, 'Thrown null'],
    ['', 'Thrown string'],
    [{ status: 500, token: 'tok_123' }, 'Thrown object'],
  ])('gives a message for a thrown %j', (thrown, message) => {
    expect(describeServerError(thrown)).toEqual({ message });
  });

  it('never throws', () => {
    const odd = new Error('x');
    Object.defineProperty(odd, 'message', {
      get() {
        throw new Error('no');
      },
    });
    expect(describeServerError(odd).message.length).toBeGreaterThan(0);
  });
});
