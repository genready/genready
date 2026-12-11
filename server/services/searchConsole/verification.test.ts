import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  selects: [] as unknown[][],
  updateWhere: vi.fn(),
  updateSet: vi.fn(),
  withAccessToken: vi.fn(),
  listSites: vi.fn(),
}));

/** A query builder: every method returns it, awaiting it takes the next queued result. */
function builder(): any {
  const b: any = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'then') {
          return (res: (v: unknown) => void) => res(h.selects.shift() ?? []);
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
        return { where: h.updateWhere };
      },
    }),
  },
}));
vi.mock('./connections', () => ({ withAccessToken: h.withAccessToken }));
vi.mock('./googleClient', async () => {
  const actual = await vi.importActual<typeof import('./googleClient')>('./googleClient');
  return { ...actual, listSites: h.listSites };
});
// runVerification pulls in the DNS resolver; keep it away from the network.
vi.mock('../authoritativeTxt', () => ({ resolveTxtAuthoritative: async () => [] }));

import { runVerification } from '../domainService';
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

beforeEach(() => {
  h.selects.length = 0;
  h.updateWhere.mockReset().mockResolvedValue(undefined);
  h.updateSet.mockReset();
  h.withAccessToken.mockReset().mockImplementation(async (_id, fn) => fn('access-token'));
  h.listSites.mockReset();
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

describe('checkSearchConsoleOwnership', () => {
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
    h.updateWhere.mockRejectedValueOnce(uniqueViolation()).mockResolvedValueOnce(undefined);
    await expect(autoVerify('u1')).resolves.toBe(1);
    expect(h.updateSet).toHaveBeenCalledTimes(2);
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
