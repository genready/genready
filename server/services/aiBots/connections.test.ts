import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';

/**
 * Cloudflare connections on the in-memory fake database, so the real joins, upserts and
 * cascades run. Transactions run one after the other (as with the row lock) and roll back.
 * Cloudflare is a fake that accepts each refresh token once. No test uses the network.
 */

const h = vi.hoisted(() => ({
  refreshTokens: vi.fn(),
  revokeToken: vi.fn(),
  readIdentity: vi.fn(),
  listZones: vi.fn(),
  log: [] as unknown[],
  tx: {
    open: 0,
    failCommits: 0,
    /** The next commit works, but its answer is lost. */
    loseAnswer: false,
    /** Runs once, after the next transaction rolled back. */
    afterRollback: null as null | (() => void),
    queue: Promise.resolve() as Promise<unknown>,
  },
}));

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../../db', async () => {
  const { fakeDb } = await import('../../tests/helpers/fakeDrizzle');
  const tables = Object.values(await import('@shared/schemas/aiBots'));
  const snapshot = () => tables.map((t) => fakeDb.rows(t).map((r) => ({ ...r })));
  const restore = (saved: Record<string, unknown>[][]) =>
    tables.forEach((t, i) => {
      const rows = fakeDb.rows(t);
      rows.splice(0, rows.length, ...saved[i]);
    });
  const run = async (fn: (tx: unknown) => Promise<unknown>) => {
    const saved = snapshot();
    let committed = false;
    h.tx.open++;
    try {
      const out = await fn(fakeDb.db);
      if (h.tx.loseAnswer) {
        h.tx.loseAnswer = false;
        committed = true;
        throw new Error('connection lost');
      }
      if (h.tx.failCommits > 0) {
        h.tx.failCommits--;
        throw new Error('commit failed');
      }
      return out;
    } catch (err) {
      if (!committed) restore(saved);
      h.tx.afterRollback?.();
      h.tx.afterRollback = null;
      throw err;
    } finally {
      h.tx.open--;
    }
  };
  const transaction = (fn: (tx: unknown) => Promise<unknown>) => {
    const result = h.tx.queue.then(() => run(fn));
    h.tx.queue = result.catch(() => undefined);
    return result;
  };
  return { db: { ...fakeDb.db, transaction } };
});
vi.mock('../../utils/logger', () => {
  const write = (...args: unknown[]) => void h.log.push(args);
  return { createLogger: () => ({ info: write, warn: write, error: write, debug: write }) };
});
vi.mock('./cloudflareClient', async () => ({
  ...(await vi.importActual<object>('./cloudflareClient')),
  refreshTokens: h.refreshTokens,
  revokeToken: h.revokeToken,
  readIdentity: h.readIdentity,
  listZones: h.listZones,
}));

import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import { domains } from '@shared/schemas/domains';
import {
  aiBotDaily,
  aiBotPageDaily,
  aiBotSites,
  cloudflareConnections as connections,
  cloudflareDomainLinks as links,
  cloudflareZones as zones,
} from '@shared/schemas/aiBots';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import { CloudflareApiError, CloudflareGrantRevokedError, type CfZone } from './cloudflareClient';
import {
  CloudflareConnectionNotFoundError,
  disconnectCloudflare,
  listCloudflareConnections,
  refreshZonesAndLinks,
  saveCloudflareConnection,
  withCloudflareToken,
} from './connections';

const KEY = 'CLOUDFLARE_TOKEN_KEY';
const HOUR_S = 3600;
const NOW = new Date('2026-12-23T02:00:00Z');
const savedKey = process.env[KEY];
let user: string;

/** The refresh tokens Cloudflare accepts now. Each one works once and gives the next one. */
let valid: Set<string>;
let refreshes: string[];

fakeDb.configure({
  uniques: [
    [connections, [['userId', 'cfUserId']]],
    [zones, [['connectionId', 'zoneId']]],
    [links, [['domainId']]],
    [aiBotSites, [['domainId']]],
  ],
  cascades: [
    { child: zones, childKey: 'connectionId', parent: connections, parentKey: 'id' },
    { child: links, childKey: 'zoneRowId', parent: zones, parentKey: 'id' },
  ],
});

beforeEach(() => {
  process.env[KEY] = 'c'.repeat(64);
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  fakeDb.reset();
  h.log.length = 0;
  Object.assign(h.tx, {
    open: 0,
    failCommits: 0,
    loseAnswer: false,
    afterRollback: null,
    queue: Promise.resolve(),
  });
  user = randomUUID();
  valid = new Set();
  refreshes = [];
  h.refreshTokens.mockReset().mockImplementation(async (token: string) => {
    refreshes.push(token);
    await Promise.resolve();
    if (!valid.delete(token)) throw new CloudflareGrantRevokedError();
    const n = refreshes.length;
    valid.add(`refresh-secret-${n}`);
    return {
      accessToken: `access-secret-${n}`,
      refreshToken: `refresh-secret-${n}`,
      expiresInS: HOUR_S,
    };
  });
  h.revokeToken.mockReset().mockResolvedValue(undefined);
  h.readIdentity.mockReset().mockResolvedValue({ sub: 'sub-1' });
  h.listZones.mockReset().mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
  if (savedKey === undefined) delete process.env[KEY];
  else process.env[KEY] = savedKey;
  // No log line of any test holds a token, plain or encrypted.
  const logged = JSON.stringify(h.log);
  expect(logged).not.toContain('secret');
  expect(logged).not.toMatch(/[0-9a-f]{24}:[0-9a-f]{32}:/);
});

type Row = Record<string, unknown>;

function seedConnection(over: Row = {}): string {
  const refresh = `refresh-secret-first-${randomUUID()}`;
  valid.add(refresh);
  return fakeDb.seed(connections, {
    userId: user,
    cfUserId: `sub-1:${randomUUID()}`,
    label: 'Acme',
    refreshTokenEnc: encryptSecret(refresh, KEY),
    status: 'active',
    lastError: null,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    ...over,
  }).id as string;
}
const seedZone = (connectionId: string, name: string, over: Row = {}): string =>
  fakeDb.seed(zones, {
    connectionId,
    userId: user,
    zoneId: `cf-${name}`,
    name,
    plan: 'Free Website',
    listed: true,
    ...over,
  }).id as string;
const seedDomain = (hostname: string, over: Row = {}): string =>
  fakeDb.seed(domains, {
    userId: user,
    hostname,
    verificationStatus: 'verified',
    archivedAt: null,
    pausedAt: null,
    ...over,
  }).id as string;
/** A link with loaded history, one Cloudflare day (totals and page) and one WordPress day. */
function seedLink(domainId: string, zoneRowId: string, over: Row = {}): void {
  fakeDb.seed(links, { domainId, zoneRowId, historyLoadedAt: NOW, lastError: null, ...over });
  for (const table of [aiBotDaily, aiBotPageDaily]) {
    fakeDb.seed(table, { domainId, source: 'cloudflare', date: '2026-12-20', bot: 'GPTBot' });
    fakeDb.seed(table, { domainId, source: 'wordpress', date: '2026-12-20', bot: 'GPTBot' });
  }
}
const cfZone = (name: string, over: Partial<CfZone> = {}): CfZone => ({
  zoneId: `cf-${name}`,
  name,
  plan: 'Free Website',
  accountId: 'acc-1',
  accountName: 'Acme',
  ...over,
});
const connection = (id: string) => fakeDb.rows(connections).find((r) => r.id === id);
const storedToken = (id: string) => decryptSecret(connection(id)?.refreshTokenEnc as string, KEY);
const linkOf = (domainId: string) => fakeDb.rows(links).find((r) => r.domainId === domainId);
const zoneRow = (id: string) => fakeDb.rows(zones).find((r) => r.id === id);
const sourcesOf = (table: object, domainId: string) =>
  fakeDb
    .rows(table)
    .filter((r) => r.domainId === domainId)
    .map((r) => r.source)
    .sort();
const BOTH = ['cloudflare', 'wordpress'];
const catchError = async (p: Promise<unknown>): Promise<Error> =>
  p.then(
    () => {
      throw new Error('expected an error');
    },
    (err: Error) => err,
  );

describe('withCloudflareToken', () => {
  it('stores the new refresh token before fn runs, and runs fn outside the transaction', async () => {
    const id = seedConnection();
    const seen = await withCloudflareToken(id, async (accessToken) => ({
      accessToken,
      stored: storedToken(id),
      open: h.tx.open,
    }));
    expect(seen).toEqual({ accessToken: 'access-secret-1', stored: 'refresh-secret-1', open: 0 });
  });

  it('keeps the access token until 60 seconds before it expires', async () => {
    const id = seedConnection();
    const token = () => withCloudflareToken(id, async (t) => t);
    expect(await token()).toBe('access-secret-1');
    vi.setSystemTime(NOW.getTime() + (HOUR_S - 61) * 1000);
    expect(await token()).toBe('access-secret-1');
    vi.setSystemTime(NOW.getTime() + (HOUR_S - 60) * 1000);
    expect(await token()).toBe('access-secret-2');
    expect(storedToken(id)).toBe('refresh-secret-2');
  });

  it('keeps the stored refresh token when Cloudflare sends none', async () => {
    const id = seedConnection();
    const before = connection(id)?.refreshTokenEnc;
    h.refreshTokens.mockResolvedValue({
      accessToken: 'access-secret-x',
      refreshToken: null,
      expiresInS: HOUR_S,
    });
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-x');
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-x');
    expect(connection(id)?.refreshTokenEnc).toBe(before);
    expect(h.refreshTokens).toHaveBeenCalledTimes(1);
  });

  it('refreshes once for two parallel calls', async () => {
    const id = seedConnection();
    const both = await Promise.all([
      withCloudflareToken(id, async (t) => t),
      withCloudflareToken(id, async (t) => t),
    ]);
    expect(both).toEqual(['access-secret-1', 'access-secret-1']);
    expect(refreshes).toHaveLength(1);
    expect(storedToken(id)).toBe('refresh-secret-1');
  });

  it('refreshes with the newest stored token when another process rotated it', async () => {
    const id = seedConnection();
    await withCloudflareToken(id, async () => undefined);
    valid = new Set(['refresh-secret-other']);
    connection(id)!.refreshTokenEnc = encryptSecret('refresh-secret-other', KEY);

    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
    expect(refreshes[1]).toBe('refresh-secret-other');
  });

  it('marks a refused grant revoked, keeps link, zone and rows, and does not ask again', async () => {
    const id = seedConnection();
    const zone = seedZone(id, 'example.com');
    const site = seedDomain('example.com');
    seedLink(site, zone);
    valid.clear();
    const fn = vi.fn();

    await expect(withCloudflareToken(id, fn)).rejects.toBeInstanceOf(CloudflareGrantRevokedError);
    expect(connection(id)).toMatchObject({
      status: 'revoked',
      lastError: 'Cloudflare access was revoked or expired.',
    });
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
    expect(zoneRow(zone)?.listed).toBe(true);
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
    expect(sourcesOf(aiBotPageDaily, site)).toEqual(BOTH);

    await expect(withCloudflareToken(id, fn)).rejects.toBeInstanceOf(CloudflareGrantRevokedError);
    expect(refreshes).toHaveLength(1);
    expect(fn).not.toHaveBeenCalled();
  });

  it('does not mark a connection that was approved again meanwhile', async () => {
    const id = seedConnection();
    valid.clear();
    h.tx.afterRollback = () => {
      connection(id)!.refreshTokenEnc = encryptSecret('refresh-secret-new', KEY);
    };
    await expect(withCloudflareToken(id, vi.fn())).rejects.toBeInstanceOf(
      CloudflareGrantRevokedError,
    );
    expect(connection(id)).toMatchObject({ status: 'active', lastError: null });
  });

  it('changes nothing when Cloudflare does not answer', async () => {
    const id = seedConnection();
    const before = { ...connection(id) };
    h.refreshTokens.mockRejectedValue(new CloudflareApiError(0, 'Cloudflare request timed out'));
    await expect(withCloudflareToken(id, vi.fn())).rejects.toBeInstanceOf(CloudflareApiError);
    expect(connection(id)).toEqual(before);
  });

  it('stores the new token again when the commit fails, without a second refresh', async () => {
    const id = seedConnection();
    h.tx.failCommits = 1;
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-1');
    expect(refreshes).toHaveLength(1);
    expect(storedToken(id)).toBe('refresh-secret-1');
  });

  it('does not refresh again when the commit worked but its answer was lost', async () => {
    const id = seedConnection();
    h.tx.loseAnswer = true;
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-1');
    expect(refreshes).toHaveLength(1);
    expect(storedToken(id)).toBe('refresh-secret-1');
  });

  it('does not run fn while the new token is not stored, and a later call recovers', async () => {
    const id = seedConnection();
    const first = storedToken(id);
    h.tx.failCommits = 2;
    const fn = vi.fn(async (t: string) => t);
    const err = await catchError(withCloudflareToken(id, fn));
    expect(err.message).not.toContain('secret');
    expect(fn).not.toHaveBeenCalled();
    expect(storedToken(id)).toBe(first);

    expect(await withCloudflareToken(id, fn)).toBe('access-secret-1');
    expect(storedToken(id)).toBe('refresh-secret-1');
    expect(refreshes).toHaveLength(1);
  });

  it('refreshes with the unsaved token when the access token expired before it was stored', async () => {
    const id = seedConnection();
    h.tx.failCommits = 2;
    await catchError(withCloudflareToken(id, vi.fn()));
    vi.setSystemTime(NOW.getTime() + 2 * HOUR_S * 1000);

    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
    expect(refreshes[1]).toBe('refresh-secret-1');
    expect(storedToken(id)).toBe('refresh-secret-2');
  });

  it('does not leak the encrypted token of a failed write', async () => {
    const id = seedConnection();
    const update = vi.spyOn(fakeDb.db, 'update');
    const { db } = await import('../../db');
    const dbUpdate = vi.spyOn(db, 'update');
    const failing = (() => {
      throw new Error('Failed query: update params: refresh-secret-enc');
    }) as never;
    update.mockImplementation(failing);
    dbUpdate.mockImplementation(failing);
    try {
      const err = await catchError(withCloudflareToken(id, vi.fn()));
      expect(err.message).toBe('Cloudflare connection could not be stored');
      expect(err.cause).toBeUndefined();
    } finally {
      update.mockRestore();
      dbUpdate.mockRestore();
    }
  });

  it('throws not found for an unknown connection', async () => {
    await expect(withCloudflareToken(randomUUID(), vi.fn())).rejects.toBeInstanceOf(
      CloudflareConnectionNotFoundError,
    );
    expect(h.refreshTokens).not.toHaveBeenCalled();
  });

  it('does not use the memory of a connection that is gone', async () => {
    const id = seedConnection();
    await withCloudflareToken(id, async () => undefined);
    await disconnectCloudflare(user, id);
    await expect(withCloudflareToken(id, vi.fn())).rejects.toBeInstanceOf(
      CloudflareConnectionNotFoundError,
    );
  });
});

describe('saveCloudflareConnection', () => {
  const tokens = (over = {}) => ({
    accessToken: 'access-secret-a',
    refreshToken: 'refresh-secret-a' as string | null,
    expiresInS: HOUR_S,
    ...over,
  });

  it('refuses a token set without a refresh token and stores nothing', async () => {
    await expect(saveCloudflareConnection(user, tokens({ refreshToken: null }))).rejects.toThrow(
      'Cloudflare sent no refresh token',
    );
    expect(fakeDb.rows(connections)).toEqual([]);
    expect(h.readIdentity).not.toHaveBeenCalled();
  });

  it('stores the token encrypted, the login with its sorted accounts, and the account names', async () => {
    h.listZones.mockResolvedValue([
      cfZone('b.com', { accountId: 'acc-2', accountName: 'Beta' }),
      cfZone('a.com', { accountId: 'acc-1', accountName: 'Acme' }),
      cfZone('c.com', { accountId: 'acc-2', accountName: 'Beta' }),
    ]);
    const id = await saveCloudflareConnection(user, tokens());
    expect(connection(id)).toMatchObject({
      userId: user,
      cfUserId: 'sub-1:acc-1,acc-2',
      label: 'Beta, Acme',
      status: 'active',
      lastError: null,
    });
    expect(connection(id)?.refreshTokenEnc).not.toContain('secret');
    expect(storedToken(id)).toBe('refresh-secret-a');
    expect(h.readIdentity).toHaveBeenCalledWith('access-secret-a');
  });

  it('accepts an approval without zones', async () => {
    const id = await saveCloudflareConnection(user, tokens());
    expect(connection(id)).toMatchObject({ cfUserId: 'sub-1:', label: 'Cloudflare' });
  });

  it('cuts the label at 320 characters', async () => {
    h.listZones.mockResolvedValue([cfZone('a.com', { accountName: 'x'.repeat(400) })]);
    const id = await saveCloudflareConnection(user, tokens());
    expect(connection(id)?.label).toBe('x'.repeat(320));
  });

  it('activates a revoked connection again and forgets its old access token', async () => {
    const id = seedConnection({ cfUserId: 'sub-1:' });
    await withCloudflareToken(id, async () => undefined);
    Object.assign(connection(id)!, { status: 'revoked', lastError: 'old' });
    valid.add('refresh-secret-a');

    expect(await saveCloudflareConnection(user, tokens())).toBe(id);
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(connection(id)).toMatchObject({ status: 'active', lastError: null });
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
    expect(refreshes[1]).toBe('refresh-secret-a');
  });

  it('never touches the connection of another user with the same login', async () => {
    const other = seedConnection({ userId: randomUUID(), cfUserId: 'sub-1:' });
    const before = { ...connection(other) };
    expect(await saveCloudflareConnection(user, tokens())).not.toBe(other);
    expect(connection(other)).toEqual(before);
  });
});

describe('refreshZonesAndLinks', () => {
  it('stores the zones and links verified, live, not paused sites only', async () => {
    const id = seedConnection();
    const site = seedDomain('blog.example.com');
    const skipped = [
      seedDomain('a.example.com', { verificationStatus: 'failed' }),
      seedDomain('b.example.com', { archivedAt: NOW }),
      seedDomain('c.example.com', { pausedAt: NOW }),
      seedDomain('d.example.com', { userId: randomUUID() }),
      seedDomain('unrelated.org'),
    ];
    h.listZones.mockResolvedValue([cfZone('example.com'), cfZone('second.com')]);

    expect(await refreshZonesAndLinks(user)).toEqual({ zones: 2, linked: 1 });

    const zone = fakeDb.rows(zones).find((z) => z.name === 'example.com');
    expect(zone).toMatchObject({ connectionId: id, userId: user, listed: true });
    expect(linkOf(site)?.zoneRowId).toBe(zone?.id);
    expect(fakeDb.rows(aiBotSites)).toEqual([
      expect.objectContaining({ domainId: site, source: 'cloudflare' }),
    ]);
    for (const domainId of skipped) expect(linkOf(domainId)).toBeUndefined();
  });

  it('switches a WordPress site to Cloudflare when its link is new', async () => {
    seedConnection();
    const site = seedDomain('example.com');
    fakeDb.seed(aiBotSites, { domainId: site, source: 'wordpress', robotsBlockedBots: ['GPTBot'] });
    h.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(fakeDb.rows(aiBotSites)).toEqual([
      expect.objectContaining({ source: 'cloudflare', robotsBlockedBots: ['GPTBot'] }),
    ]);
  });

  it('changes nothing when Cloudflare lists no zones for a connection that has zones', async () => {
    const id = seedConnection();
    const zone = seedZone(id, 'example.com');
    const site = seedDomain('example.com');
    seedLink(site, zone);
    expect(await refreshZonesAndLinks(user)).toEqual({ zones: 1, linked: 1 });
    expect(zoneRow(zone)?.listed).toBe(true);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('marks a zone that is gone, keeps the link and its rows, and clears the error later', async () => {
    const id = seedConnection();
    const zone = seedZone(id, 'example.com');
    const site = seedDomain('example.com');
    seedLink(site, zone);

    h.listZones.mockResolvedValue([cfZone('other.com')]);
    await refreshZonesAndLinks(user);
    expect(zoneRow(zone)?.listed).toBe(false);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: 'zone_missing' });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
    expect(sourcesOf(aiBotPageDaily, site)).toEqual(BOTH);

    // A zone that is not listed gets no new link.
    const late = seedDomain('late.example.com');
    await refreshZonesAndLinks(user);
    expect(linkOf(late)).toBeUndefined();

    h.listZones.mockResolvedValue([cfZone('other.com'), cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(zoneRow(zone)?.listed).toBe(true);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
  });

  it('keeps an error of the sync job on a link whose zone is listed', async () => {
    const id = seedConnection();
    const site = seedDomain('example.com');
    seedLink(site, seedZone(id, 'example.com'), { lastError: 'cloudflare_403' });
    h.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)?.lastError).toBe('cloudflare_403');
  });

  it('does not move a link when a second connection brings the same or a closer zone', async () => {
    const newer = seedConnection({ createdAt: new Date('2026-12-10T00:00:00Z') });
    const zone = seedZone(newer, 'example.com');
    const site = seedDomain('blog.example.com');
    seedLink(site, zone);
    seedConnection({ createdAt: new Date('2026-12-01T00:00:00Z') });
    h.listZones.mockResolvedValue([cfZone('example.com'), cfZone('blog.example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)?.zoneRowId).toBe(zone);
  });

  it('moves the link of a gone zone to another connection with the same zone name', async () => {
    const first = seedConnection();
    const second = seedConnection();
    const gone = seedZone(first, 'example.com', { listed: false });
    const copy = seedZone(second, 'example.com');
    const site = seedDomain('example.com');
    seedLink(site, gone, { lastError: 'zone_missing' });
    h.listZones.mockRejectedValue(new CloudflareApiError(503, 'Cloudflare API error 503'));

    await refreshZonesAndLinks(user);
    expect(linkOf(site)).toMatchObject({
      zoneRowId: copy,
      lastError: null,
      historyLoadedAt: NOW,
    });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('moves the link of a revoked connection to an active one that lists the same zone', async () => {
    const site = seedDomain('example.com');
    seedLink(site, seedZone(seedConnection({ status: 'revoked' }), 'example.com'));
    const copy = seedZone(seedConnection(), 'example.com');
    h.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)).toMatchObject({ zoneRowId: copy, historyLoadedAt: NOW });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('stores a zone once when Cloudflare lists it twice', async () => {
    seedConnection();
    h.listZones.mockResolvedValue([cfZone('example.com'), cfZone('example.com', { plan: null })]);
    expect(await refreshZonesAndLinks(user)).toEqual({ zones: 1, linked: 0 });
    expect(fakeDb.rows(zones)).toEqual([expect.objectContaining({ plan: null, listed: true })]);
  });

  it('leaves the link of a paused, archived or unverified site as it is', async () => {
    const id = seedConnection();
    const zone = seedZone(id, 'example.com', { listed: false });
    const sites = [
      seedDomain('a.example.com', { pausedAt: NOW }),
      seedDomain('b.example.com', { archivedAt: NOW }),
      seedDomain('c.example.com', { verificationStatus: 'failed' }),
    ];
    for (const site of sites) seedLink(site, zone);
    h.listZones.mockResolvedValue([cfZone('other.com')]);
    await refreshZonesAndLinks(user);
    for (const site of sites) {
      expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
    }
  });

  it('changes no link when the only connection is revoked', async () => {
    const id = seedConnection({ status: 'revoked' });
    const zone = seedZone(id, 'example.com');
    const site = seedDomain('example.com');
    const unlinked = seedDomain('new.example.com');
    seedLink(site, zone);
    expect(await refreshZonesAndLinks(user)).toEqual({ zones: 0, linked: 1 });
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
    expect(linkOf(unlinked)).toBeUndefined();
    expect(h.listZones).not.toHaveBeenCalled();
  });

  it('goes on with the other connections when one fails', async () => {
    const failing = seedConnection();
    const working = seedConnection();
    const site = seedDomain('example.com');
    h.listZones
      .mockRejectedValueOnce(new CloudflareApiError(500, 'Cloudflare API error 500'))
      .mockResolvedValueOnce([cfZone('example.com')]);
    expect(await refreshZonesAndLinks(user)).toEqual({ zones: 1, linked: 1 });
    expect(connection(failing)).toMatchObject({
      status: 'active',
      lastError: 'Cloudflare could not list the zones.',
    });
    expect(connection(working)?.lastError).toBeNull();
    expect(linkOf(site)).toBeDefined();
  });

  it('stores nothing for a connection that is disconnected during the listing', async () => {
    const id = seedConnection();
    h.listZones.mockImplementation(async () => {
      await disconnectCloudflare(user, id);
      return [cfZone('example.com')];
    });
    expect(await refreshZonesAndLinks(user)).toEqual({ zones: 0, linked: 0 });
    expect(fakeDb.rows(zones)).toEqual([]);
  });
});

describe('listCloudflareConnections', () => {
  it('gives the zones with their sites, and no token or error field', async () => {
    const id = seedConnection({ lastError: 'x' });
    const zone = seedZone(id, 'example.com');
    seedZone(id, 'beta.com');
    seedZone(id, 'gone.com', { listed: false });
    const site = seedDomain('example.com');
    const blog = seedDomain('blog.example.com');
    seedLink(site, zone);
    seedLink(blog, zone);
    seedConnection({ userId: randomUUID() });

    const view = await listCloudflareConnections(user);
    expect(view).toEqual([
      {
        id,
        label: 'Acme',
        status: 'active',
        zones: [
          { name: 'beta.com', domainIds: [] },
          { name: 'example.com', domainIds: [site, blog] },
        ],
      },
    ]);
  });

  it('shows a revoked connection and a gone zone that a site still uses', async () => {
    const id = seedConnection({ status: 'revoked' });
    const site = seedDomain('example.com');
    seedLink(site, seedZone(id, 'example.com', { listed: false }));
    expect(await listCloudflareConnections(user)).toEqual([
      expect.objectContaining({
        status: 'revoked',
        zones: [{ name: 'example.com', domainIds: [site] }],
      }),
    ]);
  });
});

describe('disconnectCloudflare', () => {
  it('removes the connection, zones, links and Cloudflare rows, and revokes the token', async () => {
    const id = seedConnection();
    const token = storedToken(id);
    const site = seedDomain('example.com');
    seedLink(site, seedZone(id, 'example.com'));

    await disconnectCloudflare(user, id);

    for (const table of [connections, zones, links]) expect(fakeDb.rows(table)).toEqual([]);
    expect(sourcesOf(aiBotDaily, site)).toEqual(['wordpress']);
    expect(sourcesOf(aiBotPageDaily, site)).toEqual(['wordpress']);
    expect(h.revokeToken.mock.calls).toEqual([[token]]);
  });

  it('moves a link to another active connection that lists the zone, and keeps its rows', async () => {
    const id = seedConnection();
    const other = seedConnection({ cfUserId: 'sub-2:acc-1' });
    const copy = seedZone(other, 'example.com');
    const kept = seedDomain('example.com');
    const dropped = seedDomain('single.com');
    seedLink(kept, seedZone(id, 'example.com'));
    seedLink(dropped, seedZone(id, 'single.com'));

    await disconnectCloudflare(user, id);

    expect(linkOf(kept)).toMatchObject({ zoneRowId: copy, historyLoadedAt: NOW });
    expect(sourcesOf(aiBotDaily, kept)).toEqual(BOTH);
    expect(linkOf(dropped)).toBeUndefined();
    expect(sourcesOf(aiBotDaily, dropped)).toEqual(['wordpress']);
  });

  it('does not move a link to a revoked connection, a gone zone or another user', async () => {
    const id = seedConnection();
    const site = seedDomain('example.com');
    seedLink(site, seedZone(id, 'example.com'));
    seedZone(seedConnection({ status: 'revoked' }), 'example.com');
    seedZone(seedConnection(), 'example.com', { listed: false });
    const stranger = randomUUID();
    seedZone(seedConnection({ userId: stranger }), 'example.com', { userId: stranger });

    await disconnectCloudflare(user, id);
    expect(linkOf(site)).toBeUndefined();
    expect(sourcesOf(aiBotDaily, site)).toEqual(['wordpress']);
  });

  it('throws not found for the connection of another user and changes nothing', async () => {
    const id = seedConnection({ userId: randomUUID() });
    await expect(disconnectCloudflare(user, id)).rejects.toBeInstanceOf(
      CloudflareConnectionNotFoundError,
    );
    expect(connection(id)).toBeDefined();
    expect(h.revokeToken).not.toHaveBeenCalled();
  });

  it.each([
    ['an active connection of any user has the same login', 'sub-1:acc-9', 'active', 0],
    ['the other connection is revoked', 'sub-1:acc-9', 'revoked', 1],
    ['the other login only starts with the same text', 'sub-10:acc-9', 'active', 1],
    ['the login has a LIKE wildcard in it', 'sub_1:acc-9', 'active', 1],
  ])('when %s', async (_case, cfUserId, status, revokes) => {
    const id = seedConnection({ cfUserId: 'sub-1:acc-1' });
    seedConnection({ userId: randomUUID(), cfUserId, status });
    await disconnectCloudflare(user, id);
    expect(connection(id)).toBeUndefined();
    expect(h.revokeToken).toHaveBeenCalledTimes(revokes);
  });

  it('revokes the newest token when the last one was never stored', async () => {
    const id = seedConnection();
    h.tx.failCommits = 2;
    await catchError(withCloudflareToken(id, vi.fn()));
    await disconnectCloudflare(user, id);
    expect(h.revokeToken.mock.calls).toEqual([['refresh-secret-1']]);
  });

  it('ends a refresh that waits for the lock with not found, before any call', async () => {
    const id = seedConnection();
    const fn = vi.fn();
    const removed = disconnectCloudflare(user, id);
    const err = await catchError(withCloudflareToken(id, fn));
    await removed;
    expect(err).toBeInstanceOf(CloudflareConnectionNotFoundError);
    expect(refreshes).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it('is done also when the stored token cannot be read', async () => {
    const id = seedConnection({ refreshTokenEnc: 'broken' });
    await disconnectCloudflare(user, id);
    expect(connection(id)).toBeUndefined();
    expect(h.revokeToken).not.toHaveBeenCalled();
  });
});
