import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));

import { checkMeta, checkDns, checkFile } from '../services/domainService';

const T = 'TOKEN123';

describe('checkMeta', () => {
  it('confirms a matching tag', async () => {
    const r = await checkMeta(
      'example.com',
      T,
      vi.fn().mockResolvedValue(`<meta name="genready-site-verification" content="${T}">`),
    );
    expect(r.ok).toBe(true);
  });

  it('says the tag is missing, and mentions page caches', async () => {
    const r = await checkMeta(
      'example.com',
      T,
      vi.fn().mockResolvedValue('<html><head></head></html>'),
    );
    expect(r.ok).toBe(false);
    expect(r.detail).toContain('https://example.com/');
    expect(r.detail).toContain('no genready-site-verification meta tag');
    expect(r.detail).toContain('cache');
  });

  it('says when the tag holds a different token', async () => {
    const r = await checkMeta(
      'example.com',
      T,
      vi.fn().mockResolvedValue('<meta name="genready-site-verification" content="OLD999">'),
    );
    expect(r.ok).toBe(false);
    expect(r.detail).toContain('a different token');
  });

  it('says the page could not be loaded, with the reason', async () => {
    const r = await checkMeta(
      'example.com',
      T,
      vi.fn().mockRejectedValue(new Error('fetch failed: 503')),
    );
    expect(r.detail).toContain('Could not load https://example.com/');
    expect(r.detail).toContain('503');
  });

  it('asks the site for a fresh copy, past page caches', async () => {
    const fetcher = vi.fn().mockResolvedValue('');
    await checkMeta('example.com', T, fetcher);
    expect(fetcher.mock.calls[0][0]).toMatch(/^https:\/\/example\.com\/\?genready-verify=\d+$/);
  });
});

describe('checkDns', () => {
  it('says there are no TXT records', async () => {
    const r = await checkDns(
      'example.com',
      T,
      vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'ENODATA' })),
    );
    expect(r.detail).toBe(
      'No TXT records found on example.com. DNS changes can take up to an hour to appear.',
    );
  });

  it('says how many TXT records it saw and what it looked for', async () => {
    const r = await checkDns(
      'example.com',
      T,
      vi.fn().mockResolvedValue([['v=spf1 ~all'], ['google-site-verification=x']]),
    );
    expect(r.detail).toContain('Found 2 TXT records on example.com');
    expect(r.detail).toContain(`genready-verification=${T}`);
  });
});

describe('checkFile', () => {
  it('names the URL and the status when the file is missing', async () => {
    const r = await checkFile(
      'example.com',
      T,
      vi.fn().mockRejectedValue(new Error('fetch failed: 404')),
    );
    expect(r.detail).toContain(`https://example.com/.well-known/genready-${T}.txt`);
    expect(r.detail).toContain('404');
  });

  it('says when the file exists but holds something else', async () => {
    const r = await checkFile('example.com', T, vi.fn().mockResolvedValue('hello'));
    expect(r.detail).toContain('but it does not contain the token');
  });
});
