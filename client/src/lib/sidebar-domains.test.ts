import { describe, it, expect } from 'vitest';
import { buildSidebarDomains, hostnameOf } from './sidebar-domains';
import type { Domain } from './api-domains';

function domain(overrides: Partial<Domain>): Domain {
  return {
    id: 'd1',
    userId: 'u1',
    hostname: 'example.com',
    displayName: null,
    clientName: null,
    verificationStatus: 'unverified',
    verificationMethod: null,
    verificationToken: 't',
    verifiedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    latestScore: null,
    lastAnalyzedAt: null,
    pausedAt: null,
    ...overrides,
  };
}

describe('buildSidebarDomains', () => {
  it('links each domain to its dashboard and carries its score', () => {
    const { items } = buildSidebarDomains([domain({ id: 'abc', latestScore: 77 })]);
    expect(items[0]).toMatchObject({ href: '/dashboard/domains/abc', score: 77 });
  });

  it('labels by display name, falling back to hostname without www', () => {
    const { items } = buildSidebarDomains([
      domain({ id: '1', hostname: 'www.acme.io', createdAt: '2026-01-02T00:00:00Z' }),
      domain({ id: '2', hostname: 'b.com', displayName: 'Beta Shop' }),
    ]);
    expect(items.map((i) => i.label)).toEqual(['acme.io', 'Beta Shop']);
  });

  it('shows the hostname as sublabel only when the display name differs from it', () => {
    const { items } = buildSidebarDomains([
      domain({
        id: '1',
        hostname: 'b.com',
        displayName: 'Beta',
        createdAt: '2026-01-02T00:00:00Z',
      }),
      domain({ id: '2', hostname: 'c.com', displayName: 'c.com' }),
    ]);
    expect(items[0].sublabel).toBe('b.com');
    expect(items[1].sublabel).toBeNull();
  });

  it('caps the list at 3 and reports that more exist', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => domain({ id, hostname: `${id}.com` }));
    const result = buildSidebarDomains(list);
    expect(result.items).toHaveLength(3);
    expect(result.total).toBe(5);
    expect(result.hasMore).toBe(true);
  });

  it('does not report more when the account has 3 or fewer domains', () => {
    const list = ['a', 'b', 'c'].map((id) => domain({ id, hostname: `${id}.com` }));
    expect(buildSidebarDomains(list).hasMore).toBe(false);
  });

  it('orders by most recent analysis, never-analyzed domains last', () => {
    const { items } = buildSidebarDomains([
      domain({ id: 'never', hostname: 'n.com' }),
      domain({ id: 'old', hostname: 'o.com', lastAnalyzedAt: '2026-08-01T00:00:00Z' }),
      domain({ id: 'new', hostname: 'w.com', lastAnalyzedAt: '2026-09-01T00:00:00Z' }),
    ]);
    expect(items.map((i) => i.id)).toEqual(['new', 'old', 'never']);
  });

  it('pins the domain of the report being viewed first, even past the cap', () => {
    const list = [
      domain({ id: 'a', hostname: 'a.com', lastAnalyzedAt: '2026-09-04T00:00:00Z' }),
      domain({ id: 'b', hostname: 'b.com', lastAnalyzedAt: '2026-09-03T00:00:00Z' }),
      domain({ id: 'c', hostname: 'c.com', lastAnalyzedAt: '2026-09-02T00:00:00Z' }),
      domain({ id: 'mine', hostname: 'mine.com' }),
    ];
    const { items } = buildSidebarDomains(list, { currentHostname: 'mine.com' });
    expect(items.map((i) => i.id)).toEqual(['mine', 'a', 'b']);
    expect(items[0].isCurrent).toBe(true);
    expect(items[1].isCurrent).toBe(false);
  });

  it('does not mutate the input', () => {
    const input = [domain({ id: '2', hostname: 'z.com' }), domain({ id: '1', hostname: 'a.com' })];
    buildSidebarDomains(input, { currentHostname: 'a.com' });
    expect(input.map((d) => d.id)).toEqual(['2', '1']);
  });

  it('handles an empty account', () => {
    expect(buildSidebarDomains([])).toEqual({ items: [], total: 0, hasMore: false });
  });
});

describe('hostnameOf', () => {
  it('extracts a lowercased hostname without www', () => {
    expect(hostnameOf('https://WWW.Acme.io/pricing?x=1')).toBe('acme.io');
  });
  it('returns null for missing or invalid urls', () => {
    expect(hostnameOf(undefined)).toBeNull();
    expect(hostnameOf('not a url')).toBeNull();
  });
});
