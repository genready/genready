import { describe, it, expect, vi, beforeEach } from 'vitest';

const { inserts, updates, mockDb } = vi.hoisted(() => {
  const inserts: any[][] = [];
  const updates: { table: unknown; set: any }[] = [];
  const mockDb = {
    insert: () => ({
      values: async (rows: any) => {
        inserts.push(Array.isArray(rows) ? rows : [rows]);
      },
    }),
    update: (table: unknown) => ({
      set: (set: any) => {
        updates.push({ table, set });
        return { where: async () => undefined };
      },
    }),
  };
  return { inserts, updates, mockDb };
});

vi.mock('../db', () => ({ db: mockDb, pool: {} }));

import { issueGrant, storeAuthorizationCode, touchToken } from '../services/oauth/tokens';
import { domains } from '@shared/schemas/domains';

const YEAR = 365 * 24 * 60 * 60 * 1000;

beforeEach(() => {
  inserts.length = 0;
  updates.length = 0;
});

describe('site-bound OAuth tokens', () => {
  it('stores the domain on both tokens and honours the refresh lifetime', async () => {
    const before = Date.now();
    await issueGrant({
      userId: 'u1',
      clientId: 'https://example.com/c',
      scopes: ['analyze'],
      audience: 'https://genready.ai/mcp',
      domainId: 'd1',
      refreshTtlMs: YEAR,
    });
    const [access, refresh] = inserts[0];
    expect(access.domainId).toBe('d1');
    expect(refresh.domainId).toBe('d1');
    expect(refresh.expiresAt.getTime() - before).toBeGreaterThanOrEqual(YEAR);
    expect(access.expiresAt.getTime() - before).toBeLessThan(2 * 60 * 60 * 1000);
  });

  it('keeps the 30 day refresh and no domain for other grants', async () => {
    const before = Date.now();
    await issueGrant({
      userId: 'u1',
      clientId: 'https://app.example.com/c',
      scopes: ['analyze'],
      audience: 'https://genready.ai/mcp',
    });
    const [access, refresh] = inserts[0];
    expect(access.domainId).toBeNull();
    expect(refresh.domainId).toBeNull();
    const days = (refresh.expiresAt.getTime() - before) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it('stores the domain on the authorization code', async () => {
    await storeAuthorizationCode({
      userId: 'u1',
      clientId: 'https://example.com/c',
      redirectUri: 'https://example.com/cb',
      codeChallenge: 'x',
      resource: null,
      scopes: ['analyze'],
      domainId: 'd1',
    });
    expect(inserts[0][0].domainId).toBe('d1');
  });

  it('records when the connected site was last seen', async () => {
    await touchToken('t1', 'd1');
    expect(updates.map((u) => u.table)).toContain(domains);
    expect(updates.find((u) => u.table === domains)!.set.lastSeenAt).toBeInstanceOf(Date);
  });

  it('leaves domains alone for an unbound token', async () => {
    await touchToken('t1');
    expect(updates.some((u) => u.table === domains)).toBe(false);
  });
});
