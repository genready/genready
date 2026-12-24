import { vi, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { domains } from '@shared/schemas/domains';
import * as aiBotTables from '@shared/schemas/aiBots';
import { decryptSecret, encryptSecret } from '../../lib/crypto';
import type { CfZone } from '../../services/aiBots/cloudflareClient';
import { fakeDb } from './fakeDrizzle';

/**
 * Cloudflare connections on the in-memory fake database, so the real joins, upserts and
 * cascades run. Transactions run one after the other (as with the row lock) and roll back.
 * Cloudflare is a fake that accepts each refresh token once. No test uses the network.
 *
 * A test file mocks `drizzle-orm`, `../../db`, `../../utils/logger` and `./cloudflareClient`
 * with the exports of this file and calls `useFakeCloudflare()` once.
 */
const {
  aiBotDaily,
  aiBotPageDaily,
  aiBotSites,
  cloudflareConnections: connections,
  cloudflareDomainLinks: links,
  cloudflareZones: zones,
} = aiBotTables;

/** The mocked functions of the Cloudflare client. */
export const cf = {
  refreshTokens: vi.fn(),
  revokeToken: vi.fn(),
  readIdentity: vi.fn(),
  listZones: vi.fn(),
};

const logged: unknown[] = [];
const write = (...args: unknown[]) => void logged.push(args);
/** Everything that this test logged. */
export const loggedText = () => JSON.stringify(logged);
export const loggerMock = {
  createLogger: () => ({ info: write, warn: write, error: write, debug: write }),
};

export const txState = {
  open: 0,
  failCommits: 0,
  /** The next commit works, but its answer is lost. */
  loseAnswer: false,
  /** Runs once, after the next transaction rolled back. */
  afterRollback: null as null | (() => void),
  queue: Promise.resolve() as Promise<unknown>,
};

const tables = Object.values(aiBotTables);
const snapshot = () => tables.map((t) => fakeDb.rows(t).map((r) => ({ ...r })));
const restore = (saved: Record<string, unknown>[][]) =>
  tables.forEach((t, i) => {
    const rows = fakeDb.rows(t);
    rows.splice(0, rows.length, ...saved[i]);
  });
const run = async (fn: (tx: unknown) => Promise<unknown>) => {
  const saved = snapshot();
  let committed = false;
  txState.open++;
  try {
    const out = await fn(fakeDb.db);
    if (txState.loseAnswer) {
      txState.loseAnswer = false;
      committed = true;
      throw new Error('connection lost');
    }
    if (txState.failCommits > 0) {
      txState.failCommits--;
      throw new Error('commit failed');
    }
    return out;
  } catch (err) {
    if (!committed) restore(saved);
    txState.afterRollback?.();
    txState.afterRollback = null;
    throw err;
  } finally {
    txState.open--;
  }
};
const transaction = (fn: (tx: unknown) => Promise<unknown>) => {
  const result = txState.queue.then(() => run(fn));
  txState.queue = result.catch(() => undefined);
  return result;
};
export const db = { ...fakeDb.db, transaction };

export const KEY = 'CLOUDFLARE_TOKEN_KEY';
export const HOUR_S = 3600;
export const NOW = new Date('2026-12-23T02:00:00Z');
const savedKey = process.env[KEY];
export let user: string;

/** The refresh tokens Cloudflare accepts now. Each one works once and gives the next one. */
export let valid: Set<string>;
export let refreshes: string[];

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
  defaults: [[connections, () => ({ createdAt: new Date() })]],
});

export function useFakeCloudflare(): void {
  beforeEach(() => {
    process.env[KEY] = 'c'.repeat(64);
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    fakeDb.reset();
    logged.length = 0;
    Object.assign(txState, {
      open: 0,
      failCommits: 0,
      loseAnswer: false,
      afterRollback: null,
      queue: Promise.resolve(),
    });
    user = randomUUID();
    valid = new Set();
    refreshes = [];
    cf.refreshTokens.mockReset().mockImplementation(async (token: string) => {
      refreshes.push(token);
      await Promise.resolve();
      if (!valid.delete(token)) {
        // Imported here: the mock of the client imports this file.
        const client = await import('../../services/aiBots/cloudflareClient');
        throw new client.CloudflareGrantRevokedError();
      }
      const n = refreshes.length;
      valid.add(`refresh-secret-${n}`);
      return {
        accessToken: `access-secret-${n}`,
        refreshToken: `refresh-secret-${n}`,
        expiresInS: HOUR_S,
      };
    });
    cf.revokeToken.mockReset().mockResolvedValue(undefined);
    cf.readIdentity.mockReset().mockResolvedValue({ sub: 'sub-1' });
    cf.listZones.mockReset().mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (savedKey === undefined) delete process.env[KEY];
    else process.env[KEY] = savedKey;
    // No log line of any test holds a token, plain or encrypted.
    const text = loggedText();
    expect(text).not.toContain('secret');
    expect(text).not.toMatch(/[0-9a-f]{24}:[0-9a-f]{32}:/);
  });
}

type Row = Record<string, unknown>;

export function seedConnection(over: Row = {}): string {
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
export const seedZone = (connectionId: string, name: string, over: Row = {}): string =>
  fakeDb.seed(zones, {
    connectionId,
    userId: user,
    zoneId: `cf-${name}`,
    name,
    plan: 'Free Website',
    listed: true,
    ...over,
  }).id as string;
export const seedDomain = (hostname: string, over: Row = {}): string =>
  fakeDb.seed(domains, {
    userId: user,
    hostname,
    verificationStatus: 'verified',
    archivedAt: null,
    pausedAt: null,
    ...over,
  }).id as string;
/** A link with loaded history, one Cloudflare day (totals and page) and one WordPress day. */
export function seedLink(domainId: string, zoneRowId: string, over: Row = {}): void {
  fakeDb.seed(links, { domainId, zoneRowId, historyLoadedAt: NOW, lastError: null, ...over });
  for (const table of [aiBotDaily, aiBotPageDaily]) {
    fakeDb.seed(table, { domainId, source: 'cloudflare', date: '2026-12-20', bot: 'GPTBot' });
    fakeDb.seed(table, { domainId, source: 'wordpress', date: '2026-12-20', bot: 'GPTBot' });
  }
}
export const cfZone = (name: string, over: Partial<CfZone> = {}): CfZone => ({
  zoneId: `cf-${name}`,
  name,
  plan: 'Free Website',
  accountId: 'acc-1',
  accountName: 'Acme',
  ...over,
});
export const connection = (id: string) => fakeDb.rows(connections).find((r) => r.id === id);
export const storedToken = (id: string) =>
  decryptSecret(connection(id)?.refreshTokenEnc as string, KEY);
export const linkOf = (domainId: string) => fakeDb.rows(links).find((r) => r.domainId === domainId);
export const zoneRow = (id: string) => fakeDb.rows(zones).find((r) => r.id === id);
export const sourcesOf = (table: object, domainId: string) =>
  fakeDb
    .rows(table)
    .filter((r) => r.domainId === domainId)
    .map((r) => r.source)
    .sort();
export const BOTH = ['cloudflare', 'wordpress'];
export const catchError = async (p: Promise<unknown>): Promise<Error> =>
  p.then(
    () => {
      throw new Error('expected an error');
    },
    (err: Error) => err,
  );
