import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const h = vi.hoisted(() => ({
  selects: [] as unknown[][],
  updateWhere: vi.fn(),
  updateSet: vi.fn(),
  withAccessToken: vi.fn(),
  listSites: vi.fn(),
  ne: vi.fn(),
  selectError: null as Error | null,
  linkSoon: vi.fn(),
}));
vi.mock('../aiBots/linkSoon', () => ({ linkCloudflareSoon: h.linkSoon }));

/** A query builder: every method returns it, awaiting it takes the next queued result. */
function builder(): any {
  const b: any = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (res: (v: unknown) => void, rej: (e: unknown) => void) =>
            h.selectError ? rej(h.selectError) : res(h.selects.shift() ?? []);
        }
        return () => b;
      },
    },
  );
  return b;
}

vi.mock('../../db', () => ({
  db: {
    select: () => builder(),
    update: () => ({
      set: (v: unknown) => {
        h.updateSet(v);
        return { where: (...a: unknown[]) => ({ returning: () => h.updateWhere(...a) }) };
      },
    }),
  },
}));
vi.mock('drizzle-orm', async () => {
  const actual = await vi.importActual<typeof import('drizzle-orm')>('drizzle-orm');
  return {
    ...actual,
    ne: (...args: Parameters<typeof actual.ne>) => {
      h.ne(...args);
      return actual.ne(...args);
    },
  };
});
vi.mock('./connections', () => ({ withAccessToken: h.withAccessToken }));
vi.mock('./googleClient', async () => {
  const actual = await vi.importActual<typeof import('./googleClient')>('./googleClient');
  return { ...actual, listSites: h.listSites };
});
// runVerification pulls in the DNS resolver; keep it away from the network.
vi.mock('../authoritativeTxt', () => ({ resolveTxtAuthoritative: async () => [] }));

import { runVerification } from '../domainService';
import { domains } from '@shared/schemas/domains';
import { autoVerify, checkSearchConsoleOwnership } from './verification';
import { GoogleApiError, GrantRevokedError } from './googleClient';

const domain = {
  id: 'd1',
  userId: 'u1',
  hostname: 'example.com',
  verificationToken: 'tok',
  verificationStatus: 'unverified',
  verificationMethod: null,
  archivedAt: null,
} as any;

function uniqueViolation() {
  return Object.assign(new Error('Failed query'), {
    cause: Object.assign(new Error('duplicate key'), { code: '23505' }),
  });
}

const ENV = {
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  SEARCH_CONSOLE_TOKEN_KEY: 'a'.repeat(64),
  SEARCH_CONSOLE_ENABLED: '1',
};

afterEach(() => {
  for (const k of Object.keys(ENV)) delete process.env[k];
});

beforeEach(() => {
  Object.assign(process.env, ENV);
  h.selects.length = 0;
  h.selectError = null;
  h.linkSoon.mockReset();
  h.updateWhere.mockReset().mockResolvedValue([{ id: 'row' }]);
  h.updateSet.mockReset();
  h.withAccessToken.mockReset().mockImplementation(async (_id, fn) => fn('access-token'));
  h.listSites.mockReset();
  h.ne.mockReset();
});

describe('runVerification with search_console', () => {
  it('verifies when a connected account is siteOwner of the domain', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
    ]);
    const result = await runVerification(domain, 'search_console');
    expect(result.status).toBe('verified');
    expect(h.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationStatus: 'verified',
        verificationMethod: 'search_console',
      }),
    );
  });

  it('fails when the account is only siteFullUser', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser' },
    ]);
    const result = await runVerification(domain, 'search_console');
    expect(result.status).toBe('failed');
    expect(result.detail).toContain('Owner');
    expect(h.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ verificationStatus: 'failed' }),
    );
  });

  it('fails when the connection is revoked at Google', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new GrantRevokedError());
    const result = await runVerification(domain, 'search_console');
    expect(result.status).toBe('failed');
    expect(result.detail).toMatch(/revoked/i);
  });

  it('fails when the user has no active connection', async () => {
    h.selects.push([]);
    const result = await runVerification(domain, 'search_console');
    expect(result.status).toBe('failed');
    expect(h.withAccessToken).not.toHaveBeenCalled();
  });
});

describe('runVerification with search_console while Search Console is off', () => {
  it.each([
    ['the kill switch is off', 'SEARCH_CONSOLE_ENABLED'],
    ['Search Console is not configured', 'GOOGLE_CLIENT_ID'],
  ])('%s: no Google call, transient, row untouched, also past the grace', async (_l, key) => {
    delete process.env[key];
    h.selects.push([{ id: 'c1' }]);
    const old = {
      ...domain,
      verificationStatus: 'verified',
      verificationMethod: 'search_console',
      lastVerificationCheck: new Date(Date.now() - 60 * 24 * 3600 * 1000),
    } as any;
    const result = await runVerification(old, 'search_console');
    expect(result).toMatchObject({ status: 'failed', transient: true });
    expect(result.detail).toMatch(/not available/i);
    expect(h.withAccessToken).not.toHaveBeenCalled();
    expect(h.updateSet).not.toHaveBeenCalled();
  });
});

const DAY = 24 * 3600 * 1000;
/** A domain that is verified and was last checked `days` ago. */
const verifiedDomain = (days: number) =>
  ({
    ...domain,
    verificationStatus: 'verified',
    verificationMethod: 'search_console',
    lastVerificationCheck: new Date(Date.now() - days * DAY),
  }) as any;

describe('Google outage during a check', () => {
  it('keeps a domain verified 20 days after its last good check', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new GoogleApiError(503, 'unavailable'));
    const result = await runVerification(verifiedDomain(20), 'search_console');
    expect(result).toMatchObject({ status: 'failed', transient: true });
    expect(h.updateSet).not.toHaveBeenCalled();
  });

  it('treats the proof as lost 22 days after its last good check', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new GoogleApiError(503, 'unavailable'));
    const result = await runVerification(verifiedDomain(22), 'search_console');
    expect(result.status).toBe('failed');
    expect(result.transient).toBeUndefined();
    expect(h.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ verificationStatus: 'failed' }),
    );
  });

  it('is transient and leaves the domain row alone', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new GoogleApiError(503, 'unavailable'));
    const result = await runVerification(verifiedDomain(1), 'search_console');
    expect(result).toMatchObject({ status: 'failed', transient: true });
    expect(result.detail).toMatch(/could not be reached/i);
    expect(h.updateSet).not.toHaveBeenCalled();
  });

  it('is not transient when the grant is revoked', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new GrantRevokedError());
    const check = await checkSearchConsoleOwnership(domain);
    expect(check.transient).toBeUndefined();
    h.selects.push([{ id: 'c1' }]);
    const result = await runVerification(domain, 'search_console');
    expect(result.status).toBe('failed');
    expect(h.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({ verificationStatus: 'failed' }),
    );
  });

  it('is transient when another connection is revoked and one has a Google error', async () => {
    h.selects.push([{ id: 'c1' }, { id: 'c2' }]);
    h.withAccessToken
      .mockRejectedValueOnce(new GrantRevokedError())
      .mockRejectedValueOnce(new GoogleApiError(0, 'timeout'));
    expect((await checkSearchConsoleOwnership(domain)).transient).toBe(true);
  });

  it('is transient for a decrypt failure and leaves the domain row alone', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(
      new Error('SEARCH_CONSOLE_TOKEN_KEY must be a 64-char hex string'),
    );
    const result = await runVerification(verifiedDomain(1), 'search_console');
    expect(result).toMatchObject({ status: 'failed', transient: true });
    expect(result.detail).not.toContain('SEARCH_CONSOLE_TOKEN_KEY');
    expect(h.updateSet).not.toHaveBeenCalled();
  });

  it('is not transient when a clean listSites finds no proving site', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:other.com', permissionLevel: 'siteOwner' },
    ]);
    expect((await checkSearchConsoleOwnership(domain)).transient).toBeUndefined();
  });

  it('is not transient without an active connection', async () => {
    h.selects.push([]);
    expect((await checkSearchConsoleOwnership(domain)).transient).toBeUndefined();
  });
});

describe('checkSearchConsoleOwnership', () => {
  it('does not throw when the connections query fails, and calls it transient', async () => {
    h.selectError = new Error('db down');
    const r = await checkSearchConsoleOwnership(domain);
    h.selectError = null;
    expect(r).toMatchObject({ ok: false, transient: true });
  });

  it('proves a subdomain through a parent sc-domain property', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.listSites.mockResolvedValue([
      { siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' },
    ]);
    const r = await checkSearchConsoleOwnership({ ...domain, hostname: 'blog.example.com' });
    expect(r.ok).toBe(true);
  });

  it('tries the next connection when the first has no proof', async () => {
    h.selects.push([{ id: 'c1' }, { id: 'c2' }]);
    h.listSites
      .mockResolvedValueOnce([{ siteUrl: 'sc-domain:other.com', permissionLevel: 'siteOwner' }])
      .mockResolvedValueOnce([{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }]);
    expect((await checkSearchConsoleOwnership(domain)).ok).toBe(true);
  });

  it('says Google could not be reached when every connection hits a Google error', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new GoogleApiError(0, 'timeout with secret-token'));
    const r = await checkSearchConsoleOwnership(domain);
    expect(r.ok).toBe(false);
    expect(r.detail).toMatch(/could not be reached/i);
    expect(r.detail).not.toContain('secret-token');
  });

  it('does not throw on an unexpected error and does not leak its message', async () => {
    h.selects.push([{ id: 'c1' }]);
    h.withAccessToken.mockRejectedValue(new Error('decrypt failed refresh-token-abc'));
    const r = await checkSearchConsoleOwnership(domain);
    expect(r.ok).toBe(false);
    expect(r.detail).not.toContain('refresh-token-abc');
  });

  it('still proves ownership when another connection is revoked', async () => {
    h.selects.push([{ id: 'c1' }, { id: 'c2' }]);
    h.withAccessToken
      .mockRejectedValueOnce(new GrantRevokedError())
      .mockImplementationOnce(async (_id, fn) => fn('t'));
    h.listSites.mockResolvedValue([
      { siteUrl: 'https://www.example.com/', permissionLevel: 'siteOwner' },
    ]);
    expect((await checkSearchConsoleOwnership(domain)).ok).toBe(true);
  });
});

describe('autoVerify', () => {
  const props = [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }];

  it('verifies an unverified owned domain and returns the count', async () => {
    h.selects.push(props, [domain]);
    expect(await autoVerify('u1')).toBe(1);
    expect(h.updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        verificationStatus: 'verified',
        verificationMethod: 'search_console',
        verifiedAt: expect.any(Date),
      }),
    );
    expect(h.listSites).not.toHaveBeenCalled();
  });

  it('guards the update so a domain verified meanwhile keeps its method', async () => {
    h.selects.push(props, [domain]);
    await autoVerify('u1');
    expect(h.ne).toHaveBeenCalledWith(domains.verificationStatus, 'verified');
  });

  it('leaves a dns-verified domain on dns', async () => {
    h.selects.push(props, [
      { ...domain, verificationStatus: 'verified', verificationMethod: 'dns' },
    ]);
    expect(await autoVerify('u1')).toBe(0);
    expect(h.updateSet).not.toHaveBeenCalled();
  });

  it('skips a domain without siteOwner proof', async () => {
    h.selects.push(
      [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteFullUser' }],
      [domain],
    );
    expect(await autoVerify('u1')).toBe(0);
    expect(h.updateSet).not.toHaveBeenCalled();
  });

  it('skips a hostname verified by another account and does not throw', async () => {
    const other = { ...domain, id: 'd2', hostname: 'blog.example.com' };
    h.selects.push(props, [domain, other]);
    h.updateWhere.mockRejectedValueOnce(uniqueViolation()).mockResolvedValueOnce([{ id: 'd2' }]);
    await expect(autoVerify('u1')).resolves.toBe(1);
    expect(h.updateSet).toHaveBeenCalledTimes(2);
  });

  it('does not count a domain the guard filtered out', async () => {
    h.selects.push(props, [domain]);
    h.updateWhere.mockResolvedValueOnce([]);
    expect(await autoVerify('u1')).toBe(0);
    expect(h.linkSoon).not.toHaveBeenCalled();
  });

  it('starts the Cloudflare link step once for all new verified domains', async () => {
    h.selects.push(props, [domain, { ...domain, id: 'd2', hostname: 'blog.example.com' }]);
    expect(await autoVerify('u1')).toBe(2);
    expect(h.linkSoon.mock.calls).toEqual([['u1']]);
  });

  it('rethrows any other database error', async () => {
    h.selects.push(props, [domain]);
    h.updateWhere.mockRejectedValueOnce(new Error('connection reset'));
    await expect(autoVerify('u1')).rejects.toThrow('connection reset');
  });

  it('does nothing without stored properties', async () => {
    h.selects.push([], [domain]);
    expect(await autoVerify('u1')).toBe(0);
    expect(h.updateSet).not.toHaveBeenCalled();
  });
});
