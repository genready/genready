import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { UnsafeRedirectError } from '../utils/fetchWithTimeout';
import { VERIFIER_USER_AGENT } from '../utils/verifierUserAgent';
import { checkProof, proofTarget, proofUrls } from '../services/wpOnboarding/proof';

const ID = '0123456789abcdef0123456789abcdef';
const SECRET = createHash('sha256').update('the plugin secret').digest('hex');
const HASH = createHash('sha256').update(SECRET, 'ascii').digest('hex');
const ROOT = `https://example.com/wp-json/genready/v1/proof/${ID}`;
const PLAIN = `https://example.com/index.php?rest_route=/genready/v1/proof/${ID}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const status = (code: number, headers: Record<string, string> = {}) =>
  new Response(null, { status: code, headers });

const hop = vi.fn();
const plain = vi.fn();
const run = (
  over: Partial<{ siteUrl: string; proofHash: string }> = {},
  env: NodeJS.ProcessEnv = {},
) =>
  checkProof(
    { siteUrl: 'https://example.com/', proofId: ID, proofHash: HASH, ...over },
    { fetchHop: hop, plainFetch: plain as unknown as typeof fetch, env },
  );

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  hop.mockReset();
  plain.mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  warn.mockRestore();
});

describe('proofTarget', () => {
  it('keeps the exact host and drops the path', () => {
    expect(proofTarget('https://www.example.com/blog/')).toEqual({
      origin: 'https://www.example.com',
      loopback: false,
    });
    expect(proofUrls('https://example.com', ID)).toEqual([ROOT, PLAIN]);
  });

  it('refuses http, a port, and credentials', () => {
    expect(proofTarget('http://example.com/')).toBeNull();
    expect(proofTarget('https://example.com:8443/')).toBeNull();
    expect(proofTarget('https://user:pw@example.com/')).toBeNull();
  });

  it('allows only 127.0.0.1 as the loopback host, never localhost', () => {
    const env = { OAUTH_ALLOW_LOOPBACK_CLIENTS: '1', NODE_ENV: 'development' };
    expect(proofTarget('http://127.0.0.1:9411/', env)).toEqual({
      origin: 'http://127.0.0.1:9411',
      loopback: true,
    });
    expect(proofTarget('http://localhost:9411/', env)).toBeNull();
  });
});

describe('checkProof', () => {
  it('passes when the site gives the secret at the host root', async () => {
    hop.mockResolvedValueOnce(json({ secret: SECRET }));
    expect(await run()).toEqual({ ok: true });
    expect(hop).toHaveBeenCalledTimes(1);
    const [url, init, timeout, kind] = hop.mock.calls[0];
    expect(url).toBe(ROOT);
    expect(init.headers['User-Agent']).toBe(VERIFIER_USER_AGENT);
    expect(timeout).toBeLessThanOrEqual(5000);
    expect(kind).toBe('initial');
  });

  it('asks the host root of a WordPress in a subfolder', async () => {
    hop.mockResolvedValueOnce(json({ secret: SECRET }));
    await run({ siteUrl: 'https://example.com/blog/' });
    expect(hop.mock.calls[0][0]).toBe(ROOT);
  });

  it('keeps www. in the host it asks', async () => {
    hop.mockResolvedValueOnce(json({ secret: SECRET }));
    await run({ siteUrl: 'https://www.example.com/' });
    expect(hop.mock.calls[0][0]).toBe(`https://www.example.com/wp-json/genready/v1/proof/${ID}`);
  });

  it('tries the plain-permalink form once after a 404', async () => {
    hop.mockResolvedValueOnce(status(404)).mockResolvedValueOnce(json({ secret: SECRET }));
    expect(await run()).toEqual({ ok: true });
    expect(hop.mock.calls[1][0]).toBe(PLAIN);
  });

  it('tries the plain-permalink form when /wp-json/ redirects to the home page (plain permalinks)', async () => {
    hop
      .mockResolvedValueOnce(
        status(301, { location: `https://example.com/wp-json/genready/v1/proof/${ID}/` }),
      )
      .mockResolvedValueOnce(new Response('<html>home</html>', { status: 200 }))
      .mockResolvedValueOnce(json({ secret: SECRET }));
    expect(await run()).toEqual({ ok: true });
    expect(hop).toHaveBeenCalledTimes(3);
    expect(hop.mock.calls[2][0]).toBe(PLAIN);
    expect(hop.mock.calls[2][3]).toBe('initial');
  });

  it('tries the plain-permalink form after a bad_answer of the first form', async () => {
    hop.mockResolvedValueOnce(status(500)).mockResolvedValueOnce(json({ secret: SECRET }));
    expect(await run()).toEqual({ ok: true });
    expect(hop.mock.calls[1][0]).toBe(PLAIN);
  });

  it('keeps the first form reason when it fails and the second form answers 404', async () => {
    hop
      .mockResolvedValueOnce(status(302, { location: 'https://evil.example/x' }))
      .mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'redirect' });
    expect(hop).toHaveBeenCalledTimes(2);
  });

  it('gives the second form reason after a first-form 404', async () => {
    hop.mockResolvedValueOnce(status(404)).mockResolvedValueOnce(status(500));
    expect(await run()).toEqual({ ok: false, reason: 'bad_answer' });
  });

  it('gives the second form reason when both forms fail', async () => {
    hop
      .mockResolvedValueOnce(status(302, { location: 'https://evil.example/x' }))
      .mockResolvedValueOnce(status(500));
    expect(await run()).toEqual({ ok: false, reason: 'bad_answer' });
    expect(hop).toHaveBeenCalledTimes(2);
  });

  it('never asks the second form after a wrong secret from the first form', async () => {
    hop
      .mockResolvedValueOnce(json({ secret: 'f'.repeat(64) }))
      .mockResolvedValueOnce(json({ secret: SECRET }));
    expect(await run()).toEqual({ ok: false, reason: 'mismatch' });
    expect(hop).toHaveBeenCalledTimes(1);
  });

  it('fails with not_found when both forms answer 404', async () => {
    hop.mockResolvedValue(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'not_found' });
    expect(hop).toHaveBeenCalledTimes(2);
  });

  it('fails with mismatch on a wrong secret', async () => {
    hop.mockResolvedValueOnce(json({ secret: 'f'.repeat(64) }));
    expect(await run()).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('fails with bad_answer on a body over 4 KB, bad JSON, a bad secret or another status', async () => {
    // Each time the plain-permalink form answers 404, so the first form's reason stays.
    hop
      .mockResolvedValueOnce(new Response(`{"secret":"${'a'.repeat(5000)}"}`, { status: 200 }))
      .mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'bad_answer' });
    hop
      .mockResolvedValueOnce(new Response('<html>', { status: 200 }))
      .mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'bad_answer' });
    hop.mockResolvedValueOnce(json({ secret: 'ABC' })).mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'bad_answer' });
    hop.mockResolvedValueOnce(status(500)).mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'bad_answer' });
  });

  it('fails with timeout at 5 seconds, one deadline for both forms', async () => {
    vi.useFakeTimers();
    hop
      .mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(status(404)), 3000)),
      )
      .mockImplementationOnce(
        (_u: string, _i: unknown, ms: number) =>
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Request timeout after ${ms}ms`)), ms),
          ),
      );
    const result = run();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toEqual({ ok: false, reason: 'timeout' });
    expect(hop.mock.calls[1][2]).toBeLessThanOrEqual(2000);
  });

  it('follows a redirect on the same host, and fails on another host or on http', async () => {
    hop
      .mockResolvedValueOnce(
        status(301, { location: `https://example.com/wp-json/genready/v1/proof/${ID}/` }),
      )
      .mockResolvedValueOnce(json({ secret: SECRET }));
    expect(await run()).toEqual({ ok: true });
    expect(hop.mock.calls[1][3]).toBe('redirect');

    hop.mockReset();
    hop
      .mockResolvedValueOnce(status(302, { location: 'https://evil.example/x' }))
      .mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'redirect' });
    expect(hop.mock.calls[1][0]).toBe(PLAIN);

    hop.mockReset();
    hop
      .mockResolvedValueOnce(
        status(302, { location: `http://example.com/wp-json/genready/v1/proof/${ID}` }),
      )
      .mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'redirect' });
    expect(hop.mock.calls[1][0]).toBe(PLAIN);
  });

  it.each([
    ['another port on the same host', `https://example.com:8443/wp-json/genready/v1/proof/${ID}`],
    ['credentials', `https://user:pw@example.com/wp-json/genready/v1/proof/${ID}`],
    ['a Location that does not parse', 'https://[bad'],
  ])('fails with redirect on %s', async (_name, location) => {
    hop.mockResolvedValueOnce(status(302, { location })).mockResolvedValueOnce(status(404));
    expect(await run()).toEqual({ ok: false, reason: 'redirect' });
    expect(hop).toHaveBeenCalledTimes(2);
    expect(hop.mock.calls[1][0]).toBe(PLAIN);
  });

  it('follows at most 2 redirects for each form', async () => {
    hop.mockResolvedValue(
      status(302, { location: `https://example.com/wp-json/genready/v1/proof/${ID}` }),
    );
    expect(await run()).toEqual({ ok: false, reason: 'redirect' });
    expect(hop).toHaveBeenCalledTimes(6);
    expect(hop.mock.calls[3][0]).toBe(PLAIN);
  });

  it('fails with unreachable when the SSRF guard refuses a private address', async () => {
    hop.mockRejectedValueOnce(new UnsafeRedirectError('Unsafe URL: private address'));
    expect(await run()).toEqual({ ok: false, reason: 'unreachable' });
    expect(hop).toHaveBeenCalledTimes(1);
  });

  it('logs the error name and message once, with no secret, when a fetch throws', async () => {
    hop.mockRejectedValueOnce(new TypeError('fetch failed: connect ECONNREFUSED'));
    expect(await run()).toEqual({ ok: false, reason: 'unreachable' });
    expect(warn).toHaveBeenCalledTimes(1);
    const printed = JSON.stringify(warn.mock.calls);
    expect(printed).toContain('TypeError');
    expect(printed).toContain('ECONNREFUSED');
    expect(printed).not.toContain(SECRET);
    expect(printed).not.toContain(HASH);
  });

  it('fails an http site with not_https and makes no fetch', async () => {
    expect(await run({ siteUrl: 'http://example.com/' })).toEqual({
      ok: false,
      reason: 'not_https',
    });
    expect(hop).not.toHaveBeenCalled();
    expect(plain).not.toHaveBeenCalled();
  });

  it('refuses loopback without the development flag', async () => {
    expect(await run({ siteUrl: 'http://127.0.0.1:9411/' })).toEqual({
      ok: false,
      reason: 'not_https',
    });
    expect(
      await run(
        { siteUrl: 'http://127.0.0.1:9411/' },
        { OAUTH_ALLOW_LOOPBACK_CLIENTS: '1', NODE_ENV: 'production' },
      ),
    ).toEqual({ ok: false, reason: 'not_https' });
    expect(plain).not.toHaveBeenCalled();
  });

  it('allows loopback with the development flag, through a plain fetch', async () => {
    plain.mockResolvedValueOnce(json({ secret: SECRET }));
    const env = { OAUTH_ALLOW_LOOPBACK_CLIENTS: '1', NODE_ENV: 'development' };
    expect(await run({ siteUrl: 'http://127.0.0.1:9411/' }, env)).toEqual({ ok: true });
    expect(plain.mock.calls[0][0]).toBe(`http://127.0.0.1:9411/wp-json/genready/v1/proof/${ID}`);
    expect(plain.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
    expect(hop).not.toHaveBeenCalled();
  });
});
