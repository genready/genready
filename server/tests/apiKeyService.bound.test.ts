import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * A one-site key stays one-site. If generateApiKey dropped the domain id, or
 * rotateApiKey did not carry it to the replacement, the key would silently
 * become an account-wide credential.
 */

const SITE = '11111111-1111-4111-8111-111111111111';

let inserted: Record<string, unknown> | null = null;
const updates: Record<string, unknown>[] = [];
const selectResults: unknown[][] = [];

/** Chainable, awaitable at any point; resolves to the next queued select result. */
function selectChain() {
  const result = selectResults.shift() ?? [];
  const obj: any = {
    from: () => obj,
    where: () => obj,
    orderBy: () => obj,
    limit: () => obj,
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(ok, bad),
  };
  return obj;
}

vi.mock('../db', () => ({
  db: {
    select: vi.fn(() => selectChain()),
    insert: vi.fn(() => ({
      values: (v: Record<string, unknown>) => {
        inserted = v;
        return {
          returning: async () => [
            {
              id: 'new-key',
              keyPrefix: v.keyPrefix,
              name: v.name,
              scopes: v.scopes,
              createdAt: new Date(),
            },
          ],
        };
      },
    })),
    update: vi.fn(() => ({
      set: (v: Record<string, unknown>) => {
        updates.push(v);
        return { where: () => ({ catch: () => undefined, returning: async () => [] }) };
      },
    })),
  },
}));

beforeEach(() => {
  inserted = null;
  selectResults.length = 0;
  updates.length = 0;
});

describe('validateApiKey', () => {
  it("keeps the last real IP when the call comes over loopback ('unknown')", async () => {
    const { createHash } = await import('crypto');
    const { validateApiKey } = await import('../services/apiKeyService');
    const key = 'gr_live_LoopbackIpTest000000000000000';
    const keyHash = createHash('sha256').update(key).digest('hex');
    selectResults.push([
      { id: 'k1', userId: 'u1', keyHash, scopes: [], name: 'n', domainId: null, revokedAt: null },
    ]);

    expect(await validateApiKey(key, 'unknown')).not.toBeNull();
    expect(await validateApiKey(key, '203.0.113.7')).not.toBeNull(); // cached path

    expect(updates[0]).not.toHaveProperty('lastIp');
    expect(updates[1]).toMatchObject({ lastIp: '203.0.113.7' });
  });
});

describe('generateApiKey', () => {
  it('stores the domain id on a one-site key', async () => {
    const { generateApiKey } = await import('../services/apiKeyService');
    selectResults.push([{ count: 0 }]);
    await generateApiKey('user-1', 'My site', ['analyze'], SITE);
    expect(inserted?.domainId).toBe(SITE);
  });

  it('stores no domain id on an ordinary key', async () => {
    const { generateApiKey } = await import('../services/apiKeyService');
    selectResults.push([{ count: 0 }]);
    await generateApiKey('user-1', 'CI', ['analyze']);
    expect(inserted?.domainId).toBeNull();
  });

  it('writes through a transaction handle when it gets one', async () => {
    const { db } = await import('../db');
    vi.mocked(db.insert).mockClear();
    const txInsert = vi.fn(() => ({
      values: (v: Record<string, unknown>) => ({
        returning: async () => [
          {
            id: 'tx-key',
            keyPrefix: v.keyPrefix,
            name: v.name,
            scopes: v.scopes,
            createdAt: new Date(),
          },
        ],
      }),
    }));
    const tx = { select: vi.fn(() => selectChain()), insert: txInsert } as any;
    const { generateApiKey } = await import('../services/apiKeyService');
    const key = await generateApiKey('u1', 'WordPress: example.com', ['analyze'], SITE, tx);
    expect(key.id).toBe('tx-key');
    expect(txInsert).toHaveBeenCalledTimes(1);
    expect(db.insert).not.toHaveBeenCalled();
  });
});

describe('rotateApiKey', () => {
  const oldKey = (over: Record<string, unknown> = {}) => ({
    id: 'old-key',
    userId: 'user-1',
    name: 'My site',
    scopes: ['analyze', 'domain:write'],
    domainId: SITE,
    expiresAt: null,
    revokedAt: null,
    ...over,
  });

  it('carries the domain id to the new key', async () => {
    const { rotateApiKey } = await import('../services/apiKeyService');
    selectResults.push([oldKey()], [{ count: 1 }]);
    await rotateApiKey('old-key', 'user-1');
    expect(inserted?.domainId).toBe(SITE);
    expect(inserted?.scopes).toEqual(['analyze', 'domain:write']);
  });

  it('keeps an ordinary key ordinary', async () => {
    const { rotateApiKey } = await import('../services/apiKeyService');
    selectResults.push([oldKey({ domainId: null })], [{ count: 1 }]);
    await rotateApiKey('old-key', 'user-1');
    expect(inserted?.domainId).toBeNull();
  });
});

describe('listApiKeys', () => {
  it('selects the domain id so the key list can show the site', async () => {
    const { db } = await import('../db');
    const { listApiKeys } = await import('../services/apiKeyService');
    const fields: string[] = [];
    (db.select as any).mockImplementationOnce((f: Record<string, unknown>) => {
      fields.push(...Object.keys(f));
      return selectChain();
    });
    await listApiKeys('user-1');
    expect(fields).toContain('domainId');
  });
});
