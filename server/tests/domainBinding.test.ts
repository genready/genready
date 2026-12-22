import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGetDomain } = vi.hoisted(() => ({ mockGetDomain: vi.fn() }));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../services/domainService', async () => {
  const actual = await vi.importActual<typeof import('../services/domainService')>(
    '../services/domainService',
  );
  return { normalizeHostname: actual.normalizeHostname, getDomain: mockGetDomain };
});

import {
  bindingAllowsDomainId,
  bindingAllowsHost,
  bindingAllowsOwnerKey,
  hostOf,
  resolveBinding,
} from '../middleware/domainBinding';

describe('domain binding', () => {
  const bound = { domainId: 'd1', hostname: 'example.com' };
  const free = { domainId: null, hostname: null };

  it('lets an unbound credential reach any host', () => {
    expect(bindingAllowsHost(free, 'other.com')).toBe(true);
  });
  it('lets an unbound credential reach an unparseable URL', () => {
    expect(bindingAllowsHost(free, hostOf('not a url'))).toBe(true);
  });
  it('treats www and the bare host as the same site', () => {
    expect(bindingAllowsHost(bound, hostOf('https://www.example.com/a'))).toBe(true);
  });
  it('lets the bound host through with a port or a bare origin', () => {
    expect(bindingAllowsHost(bound, hostOf('https://example.com:8443/x'))).toBe(true);
    expect(bindingAllowsHost(bound, hostOf('https://example.com'))).toBe(true);
  });
  it('hides a report on another host', () => {
    expect(bindingAllowsHost(bound, hostOf('https://evil.com/'))).toBe(false);
  });
  it('refuses a subdomain', () => {
    expect(bindingAllowsHost(bound, hostOf('https://shop.example.com/'))).toBe(false);
  });
  it('refuses a host that only starts or ends with the bound name', () => {
    expect(bindingAllowsHost(bound, hostOf('https://example.com.evil.com/'))).toBe(false);
    expect(bindingAllowsHost(bound, hostOf('https://notexample.com/'))).toBe(false);
  });
  it('refuses an unparseable URL', () => {
    expect(bindingAllowsHost(bound, hostOf('not a url'))).toBe(false);
  });
  it('refuses everything when the bound domain is gone', () => {
    expect(bindingAllowsHost({ domainId: 'd1', hostname: null }, 'example.com')).toBe(false);
  });
});

describe('bindingAllowsDomainId', () => {
  it('allows any domain to an unbound credential', () => {
    expect(bindingAllowsDomainId({ domainId: null, hostname: null }, 'd9')).toBe(true);
  });
  it('allows only the bound domain', () => {
    const bound = { domainId: 'd1', hostname: 'example.com' };
    expect(bindingAllowsDomainId(bound, 'd1')).toBe(true);
    expect(bindingAllowsDomainId(bound, 'd2')).toBe(false);
  });
  it('allows nothing once the bound domain is gone', () => {
    expect(bindingAllowsDomainId({ domainId: 'd1', hostname: null }, 'd1')).toBe(false);
  });
});

describe('bindingAllowsOwnerKey', () => {
  const bound = { domainId: 'd1', hostname: 'example.com' };

  it('lets an unbound credential reach any owner', () => {
    expect(bindingAllowsOwnerKey({ domainId: null, hostname: null }, 'domain:d2')).toBe(true);
  });
  it('allows the bound domain and its origin', () => {
    expect(bindingAllowsOwnerKey(bound, 'domain:d1')).toBe(true);
    expect(bindingAllowsOwnerKey(bound, 'origin:https://www.example.com')).toBe(true);
  });
  it('refuses another domain, another origin and unknown shapes', () => {
    expect(bindingAllowsOwnerKey(bound, 'domain:d2')).toBe(false);
    expect(bindingAllowsOwnerKey(bound, 'origin:https://other.com')).toBe(false);
    expect(bindingAllowsOwnerKey(bound, 'whatever')).toBe(false);
  });
  it('refuses everything when the bound domain is gone', () => {
    expect(bindingAllowsOwnerKey({ domainId: 'd1', hostname: null }, 'domain:d1')).toBe(false);
  });
});

describe('resolveBinding', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is unbound, without a database read, for a credential with no domain', async () => {
    const req: any = { apiKey: { id: 'k', domainId: null } };
    expect(await resolveBinding(req)).toEqual({ domainId: null, hostname: null });
    expect(mockGetDomain).not.toHaveBeenCalled();
  });
  it('loads the bound domain once per request', async () => {
    mockGetDomain.mockResolvedValue({
      id: 'd1',
      userId: 'u1',
      hostname: 'www.Example.com',
      archivedAt: null,
    });
    const req: any = {
      apiKey: { id: 'k', userId: 'u1', domainId: 'd1' },
      account: { actorId: 'u1', ownerId: 'u1' },
    };
    expect(await resolveBinding(req)).toEqual({ domainId: 'd1', hostname: 'example.com' });
    await resolveBinding(req);
    expect(mockGetDomain).toHaveBeenCalledTimes(1);
  });
  it('has no hostname when the domain is gone or archived', async () => {
    mockGetDomain.mockResolvedValue(null);
    expect(await resolveBinding({ apiKey: { userId: 'u1', domainId: 'd1' } } as any)).toEqual({
      domainId: 'd1',
      hostname: null,
    });
    mockGetDomain.mockResolvedValue({
      id: 'd1',
      userId: 'u1',
      hostname: 'example.com',
      archivedAt: new Date(),
    });
    expect(await resolveBinding({ apiKey: { userId: 'u1', domainId: 'd1' } } as any)).toEqual({
      domainId: 'd1',
      hostname: null,
    });
  });
  it('has no hostname when the bound domain belongs to another user', async () => {
    mockGetDomain.mockResolvedValue({
      id: 'd1',
      userId: 'other-user',
      hostname: 'example.com',
      archivedAt: null,
    });
    const binding = await resolveBinding({ apiKey: { userId: 'u1', domainId: 'd1' } } as any);
    expect(binding).toEqual({ domainId: 'd1', hostname: null });
    expect(bindingAllowsHost(binding, 'example.com')).toBe(false);
    expect(bindingAllowsDomainId(binding, 'd1')).toBe(false);
    expect(bindingAllowsOwnerKey(binding, 'domain:d1')).toBe(false);
  });

  // Phase 3e: a key belongs to its creator (apiKey.userId), the site to the account owner.
  describe('a key of a team member', () => {
    const member = { id: 'k', userId: 'member-1', domainId: 'd1' };
    const site = (userId: string) => ({
      id: 'd1',
      userId,
      hostname: 'example.com',
      archivedAt: null,
    });

    it('is bound to the site of the account owner', async () => {
      mockGetDomain.mockResolvedValue(site('owner-1'));
      const req: any = { apiKey: member, account: { actorId: 'member-1', ownerId: 'owner-1' } };
      expect(await resolveBinding(req)).toEqual({ domainId: 'd1', hostname: 'example.com' });
    });

    it('sees nothing on a site of another owner, also one of its own row', async () => {
      const account = { actorId: 'member-1', ownerId: 'owner-1' };
      mockGetDomain.mockResolvedValue(site('other-owner'));
      expect(await resolveBinding({ apiKey: member, account } as any)).toEqual({
        domainId: 'd1',
        hostname: null,
      });
      mockGetDomain.mockResolvedValue(site('member-1'));
      expect(await resolveBinding({ apiKey: member, account } as any)).toEqual({
        domainId: 'd1',
        hostname: null,
      });
    });

    it('sees nothing when the request has no account, even for the key creator site', async () => {
      mockGetDomain.mockResolvedValue(site('member-1'));
      expect(await resolveBinding({ apiKey: member } as any)).toEqual({
        domainId: 'd1',
        hostname: null,
      });
    });
  });
});
