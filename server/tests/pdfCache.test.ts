import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  removeCachedPdfsForClient,
  pdfCacheFilename,
  isExpiredCacheEntry,
  PDF_CACHE_TTL_MS,
  PDF_CACHE_VERSION,
  pdfCacheVersionTag,
  buildTagFor,
} from '../utils/pdfCache';

const V = pdfCacheVersionTag();

describe('pdfCacheFilename', () => {
  it('keys by report, user, branding variant, and layout version', () => {
    expect(
      pdfCacheFilename({ kind: 'report', id: 'job-1', userId: 'user-9', whiteLabel: false }),
    ).toBe(`report.job-1.user-9.std.${V}.pdf`);
    expect(
      pdfCacheFilename({ kind: 'report', id: 'job-1', userId: 'user-9', whiteLabel: true }),
    ).toBe(`report.job-1.user-9.wl.${V}.pdf`);
  });

  it('different users never share a cache entry (history/branding are user-scoped)', () => {
    expect(
      pdfCacheFilename({ kind: 'report', id: 'job-1', userId: 'user-a', whiteLabel: false }),
    ).not.toBe(
      pdfCacheFilename({ kind: 'report', id: 'job-1', userId: 'user-b', whiteLabel: false }),
    );
  });

  it('white-label brand tag changes the cache key, so branding edits bust the cache', () => {
    const a = pdfCacheFilename({
      kind: 'report',
      id: 'job-1',
      userId: 'user-9',
      whiteLabel: true,
      brandTag: 'aaaa1111',
    });
    const b = pdfCacheFilename({
      kind: 'report',
      id: 'job-1',
      userId: 'user-9',
      whiteLabel: true,
      brandTag: 'bbbb2222',
    });
    expect(a).toBe(`report.job-1.user-9.wl-aaaa1111.${V}.pdf`);
    expect(a).not.toBe(b);
  });

  it('brand tag only affects white-label entries, not standard ones', () => {
    expect(
      pdfCacheFilename({
        kind: 'report',
        id: 'job-1',
        userId: 'user-9',
        whiteLabel: false,
        brandTag: 'aaaa1111',
      }),
    ).toBe(`report.job-1.user-9.std.${V}.pdf`);
  });

  it('falls back to anon for missing user ids', () => {
    expect(
      pdfCacheFilename({ kind: 'report', id: 'job-1', userId: undefined, whiteLabel: false }),
    ).toBe(`report.job-1.anon.std.${V}.pdf`);
  });

  it('sanitizes path-unsafe characters', () => {
    expect(
      pdfCacheFilename({ kind: 'report', id: '../evil', userId: 'user/../9', whiteLabel: false }),
    ).not.toMatch(/[/\\]|\.\./);
  });
});

describe('isExpiredCacheEntry', () => {
  const now = new Date('2026-07-07T12:00:00Z').getTime();

  it('keeps entries younger than the TTL', () => {
    expect(isExpiredCacheEntry(now - PDF_CACHE_TTL_MS + 60_000, now)).toBe(false);
  });

  it('expires entries older than the TTL', () => {
    expect(isExpiredCacheEntry(now - PDF_CACHE_TTL_MS - 60_000, now)).toBe(true);
  });
});

describe('cache key: document kind and version', () => {
  const base = { id: 'job-1', userId: 'u1', whiteLabel: true, brandTag: 'abc123' } as const;

  it('is at version 3, so the v2 layout stops being served', () => {
    expect(PDF_CACHE_VERSION).toBe(3);
    expect(pdfCacheFilename({ ...base, kind: 'report' })).toMatch(/\.v3-([0-9a-f]{8}|dev)\.pdf$/);
  });

  it('keeps report and site PDFs in separate entries for the same id', () => {
    expect(pdfCacheFilename({ ...base, kind: 'report' })).not.toBe(
      pdfCacheFilename({ ...base, kind: 'site' }),
    );
  });

  it('still busts on a branding change', () => {
    expect(pdfCacheFilename({ ...base, kind: 'site' })).not.toBe(
      pdfCacheFilename({ ...base, kind: 'site', brandTag: 'def456' }),
    );
  });

  it('still separates users, because score history is user-filtered', () => {
    expect(pdfCacheFilename({ ...base, kind: 'site' })).not.toBe(
      pdfCacheFilename({ ...base, kind: 'site', userId: 'u2' }),
    );
  });

  it('separates the two variants', () => {
    expect(pdfCacheFilename({ ...base, kind: 'site', whiteLabel: false })).toContain('.std.');
    expect(pdfCacheFilename({ ...base, kind: 'site' })).toContain('.wl-abc123.');
  });
});

describe('PDF cache build tag', () => {
  // The layout version was a hand-bumped constant, so every PDF layout fix
  // deployed on 2026-10-04 kept serving the cached old layout. The client
  // build's manifest changes whenever the print code does.
  it('changes when the client build changes', () => {
    expect(buildTagFor('{"a.js":1}')).not.toBe(buildTagFor('{"a.js":2}'));
    expect(buildTagFor('{"a.js":1}')).toMatch(/^[0-9a-f]{8}$/);
  });

  it('falls back to a fixed tag without a build (dev, tests)', () => {
    expect(buildTagFor(null)).toBe('dev');
  });

  it('puts the build tag in every cache filename', () => {
    expect(pdfCacheVersionTag()).toMatch(/^v\d+-([0-9a-f]{8}|dev)$/);
  });
});

describe('pdfCacheFilename for a client report', () => {
  const owner = 'owner-9';
  const key = (clientId: string, version: string, userId = owner) => ({
    kind: 'client' as const,
    id: `${clientId}-${version}`,
    userId,
    whiteLabel: true,
    brandTag: 'abc123',
  });

  it('differs for client A and client B of one owner', () => {
    expect(pdfCacheFilename(key('client-a', 'v1'))).not.toBe(
      pdfCacheFilename(key('client-b', 'v1')),
    );
  });

  it('differs for a new data version', () => {
    expect(pdfCacheFilename(key('client-a', 'aaaaaaaaaaaa'))).not.toBe(
      pdfCacheFilename(key('client-a', 'bbbbbbbbbbbb')),
    );
  });

  it('has the kind first and the owner id as the third segment', () => {
    const name = pdfCacheFilename(key('c1', 'abcdef123456'));
    expect(name.startsWith('client.')).toBe(true);
    expect(name.split('.')[2]).toBe(owner);
  });

  it('never shares a file with a site or a report of the same id', () => {
    const id = 'same-id';
    const names = (['report', 'site', 'client'] as const).map((kind) =>
      pdfCacheFilename({ kind, id, userId: owner, whiteLabel: true, brandTag: 'abc123' }),
    );
    expect(new Set(names).size).toBe(3);
  });
});

describe('removeCachedPdfsForClient', () => {
  const key = (kind: 'client' | 'site', id: string, userId: string, brandTag = 'abc123') =>
    pdfCacheFilename({ kind, id, userId, whiteLabel: true, brandTag });

  it('removes every version and brand of that client of that owner, and nothing else', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfcache-'));
    const mine = [
      key('client', 'client-a-v1', 'owner-1'),
      key('client', 'client-a-v2', 'owner-1', 'other999'),
    ];
    const keep = [
      key('client', 'client-b-v1', 'owner-1'),
      key('client', 'client-a-v1', 'owner-2'),
      key('site', 'client-a-v1', 'owner-1'),
      key('client', 'client-ab-v1', 'owner-1'),
    ];
    for (const name of [...mine, ...keep]) fs.writeFileSync(path.join(dir, name), 'x');
    try {
      await removeCachedPdfsForClient('owner-1', 'client-a', dir);
      expect(fs.readdirSync(dir).sort()).toEqual([...keep].sort());
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not throw when the cache directory does not exist', async () => {
    await expect(
      removeCachedPdfsForClient('owner-1', 'client-a', path.join(os.tmpdir(), 'no-such-pdfcache')),
    ).resolves.toBeUndefined();
  });
});
