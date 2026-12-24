import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';

/** Approvals, zones, links and the disconnect, on the fakes of `fakeCloudflare`. */

vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('../../tests/helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../../db', async () => ({
  db: (await import('../../tests/helpers/fakeCloudflare')).db,
}));
vi.mock(
  '../../utils/logger',
  async () => (await import('../../tests/helpers/fakeCloudflare')).loggerMock,
);
vi.mock('./cloudflareClient', async () => ({
  ...(await vi.importActual<object>('./cloudflareClient')),
  ...(await import('../../tests/helpers/fakeCloudflare')).cf,
}));

import { fakeDb } from '../../tests/helpers/fakeDrizzle';
import {
  BOTH,
  HOUR_S,
  NOW,
  catchError,
  cf,
  cfZone,
  connection,
  db,
  linkOf,
  loggedText,
  refreshes,
  seedConnection,
  seedDomain,
  seedLink,
  seedZone,
  sourcesOf,
  storedToken,
  txState,
  user,
  valid,
  zoneRow,
  useFakeCloudflare,
} from '../../tests/helpers/fakeCloudflare';
import {
  aiBotDaily,
  aiBotPageDaily,
  aiBotSites,
  cloudflareConnections as connections,
  cloudflareDomainLinks as links,
  cloudflareZones as zones,
} from '@shared/schemas/aiBots';
import { BROWSER_READ, CloudflareApiError } from './cloudflareClient';
import {
  disconnectCloudflare,
  refreshZonesAndLinks,
  revokeAllApprovals,
  saveCloudflareConnection,
} from './connections';
import { CloudflareConnectionNotFoundError, withCloudflareToken } from './connectionTokens';

useFakeCloudflare();

/** The hash that `cf_user_id` holds after the login. */
const hashOf = (accountIds: string) => createHash('sha256').update(accountIds).digest('hex');

describe('saveCloudflareConnection', () => {
  const tokens = (over = {}) => ({
    accessToken: 'access-secret-a',
    refreshToken: 'refresh-secret-a' as string | null,
    expiresInS: HOUR_S,
    scope: 'analytics.read zone.read',
    ...over,
  });

  it('refuses a token set without a refresh token and stores nothing', async () => {
    await expect(saveCloudflareConnection(user, tokens({ refreshToken: null }))).rejects.toThrow(
      'Cloudflare sent no refresh token',
    );
    expect(fakeDb.rows(connections)).toEqual([]);
    expect(cf.readIdentity).not.toHaveBeenCalled();
    expect(cf.revokeToken.mock.calls).toEqual([['access-secret-a']]);
  });

  it('stores the token encrypted, the login with its sorted accounts, and the account names', async () => {
    cf.listZones.mockResolvedValue([
      cfZone('b.com', { accountId: 'acc-2', accountName: 'Beta' }),
      cfZone('a.com', { accountId: 'acc-1', accountName: 'Acme' }),
      cfZone('c.com', { accountId: 'acc-2', accountName: 'Beta' }),
    ]);
    const id = await saveCloudflareConnection(user, tokens());
    expect(connection(id)).toMatchObject({
      userId: user,
      cfUserId: `sub-1:${hashOf('acc-1,acc-2')}`,
      label: 'Beta, Acme',
      status: 'active',
      lastError: null,
    });
    expect(connection(id)?.refreshTokenEnc).not.toContain('secret');
    expect(storedToken(id)).toBe('refresh-secret-a');
    // A browser waits for the save, so its reads must not pause for long.
    expect(cf.readIdentity).toHaveBeenCalledWith('access-secret-a', BROWSER_READ);
    expect(cf.listZones).toHaveBeenCalledWith('access-secret-a', BROWSER_READ);
  });

  it('accepts an approval without zones', async () => {
    const id = await saveCloudflareConnection(user, tokens());
    expect(connection(id)).toMatchObject({
      cfUserId: `sub-1:${hashOf('')}`,
      label: 'Cloudflare',
    });
  });

  it('gives an identity of one length, by the set of accounts and not by the order', async () => {
    const save = async (accountIds: string[]) => {
      cf.listZones.mockResolvedValue(
        accountIds.map((accountId) => cfZone(`${accountId}.com`, { accountId })),
      );
      return connection(await saveCloudflareConnection(user, tokens()))?.cfUserId as string;
    };
    const many = Array.from({ length: 200 }, (_, i) => `acc-${i}`);
    const one = await save(['acc-0']);
    const all = await save(many);
    expect(all).toHaveLength(one.length);
    expect(await save([...many].reverse())).toBe(all);
    expect(await save(many.slice(1))).not.toBe(all);
    expect(new Set([one, all]).size).toBe(2);
  });

  it('cuts the label at 320 characters', async () => {
    cf.listZones.mockResolvedValue([cfZone('a.com', { accountName: 'x'.repeat(400) })]);
    const id = await saveCloudflareConnection(user, tokens());
    expect(connection(id)?.label).toBe('x'.repeat(320));
  });

  it('activates a revoked connection again and forgets its old access token', async () => {
    const id = seedConnection({ cfUserId: `sub-1:${hashOf('')}` });
    await withCloudflareToken(id, async () => undefined);
    Object.assign(connection(id)!, { status: 'revoked', lastError: 'old' });
    valid.add('refresh-secret-a');

    expect(await saveCloudflareConnection(user, tokens())).toBe(id);
    expect(fakeDb.rows(connections)).toHaveLength(1);
    expect(connection(id)).toMatchObject({ status: 'active', lastError: null });
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
    expect(refreshes[1]).toBe('refresh-secret-a');
  });

  /** A stored connection that `tokens()` approves again. */
  const approved = () => seedConnection({ cfUserId: `sub-1:${hashOf('')}` });

  it('revokes the replaced token after the new one is stored', async () => {
    const id = approved();
    const old = storedToken(id);
    let atRevoke: unknown;
    cf.revokeToken.mockImplementation(async () => {
      atRevoke = { stored: storedToken(id), open: txState.open };
    });
    await saveCloudflareConnection(user, tokens());
    expect(cf.revokeToken.mock.calls).toEqual([[old]]);
    expect(atRevoke).toEqual({ stored: 'refresh-secret-a', open: 0 });
  });

  it('revokes the newer token of a refresh whose commit failed', async () => {
    const id = approved();
    txState.failCommits = 2;
    await catchError(withCloudflareToken(id, vi.fn()));
    await saveCloudflareConnection(user, tokens());
    expect(cf.revokeToken.mock.calls).toEqual([['refresh-secret-1']]);
  });

  it('revokes nothing for a first approval', async () => {
    await saveCloudflareConnection(user, tokens());
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });

  it('revokes the new approval and keeps the old one when the write fails', async () => {
    const id = approved();
    const old = storedToken(id);
    txState.failCommits = 1;
    const err = await catchError(saveCloudflareConnection(user, tokens()));
    expect(err.message).toBe('Cloudflare connection could not be stored');
    expect(cf.revokeToken.mock.calls).toEqual([['refresh-secret-a']]);
    expect(storedToken(id)).toBe(old);
  });

  it('revokes the new approval when Cloudflare does not list the zones', async () => {
    cf.listZones.mockRejectedValue(new CloudflareApiError(429, 'Cloudflare API error 429'));
    expect(await catchError(saveCloudflareConnection(user, tokens()))).toMatchObject({
      status: 429,
    });
    expect(cf.revokeToken.mock.calls).toEqual([['refresh-secret-a']]);
  });

  it('is done when only the answer of the commit was lost, and revokes the replaced token', async () => {
    seedConnection({ refreshTokenEnc: 'broken' });
    const id = approved();
    const old = storedToken(id);
    txState.loseAnswer = true;
    expect(await saveCloudflareConnection(user, tokens())).toBe(id);
    expect(storedToken(id)).toBe('refresh-secret-a');
    expect(cf.revokeToken.mock.calls).toEqual([[old]]);
  });

  it('revokes nothing when it cannot read if the approval is stored', async () => {
    txState.failCommits = 1;
    const select = vi.spyOn(db, 'select').mockImplementation(() => {
      throw new Error('no answer for refresh-secret-a');
    });
    try {
      const err = await catchError(saveCloudflareConnection(user, tokens()));
      expect(err.message).toBe('Cloudflare connection could not be stored');
      expect(cf.revokeToken).not.toHaveBeenCalled();
    } finally {
      select.mockRestore();
    }
  });

  it('does not wait for the revoke of the replaced token', async () => {
    const id = approved();
    cf.revokeToken.mockReturnValue(new Promise(() => {}));
    expect(await saveCloudflareConnection(user, tokens())).toBe(id);
  });

  it('is done also when the replaced token cannot be read', async () => {
    const id = approved();
    connection(id)!.refreshTokenEnc = 'broken';
    expect(await saveCloudflareConnection(user, tokens())).toBe(id);
    expect(storedToken(id)).toBe('refresh-secret-a');
    expect(cf.revokeToken).not.toHaveBeenCalled();
    expect(loggedText()).toContain('Cloudflare revoke skipped');
  });

  it('stores the zones, so a disconnect of the old connection keeps the rows', async () => {
    const first = seedConnection();
    const site = seedDomain('example.com');
    seedLink(site, seedZone(first, 'example.com'));
    cf.listZones.mockResolvedValueOnce([cfZone('example.com')]);
    cf.listZones.mockRejectedValue(new CloudflareApiError(503, 'Cloudflare API error 503'));

    valid.add('refresh-secret-a');
    const id = await saveCloudflareConnection(user, tokens());
    const copy = fakeDb.rows(zones).find((z) => z.connectionId === id);
    expect(copy).toMatchObject({ name: 'example.com', userId: user, listed: true });

    await refreshZonesAndLinks(user);
    await disconnectCloudflare(user, first);
    expect(linkOf(site)?.zoneRowId).toBe(copy?.id);
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('clears the lost access of its links only, and no other error', async () => {
    const id = approved();
    const other = seedConnection({ status: 'revoked' });
    const link = (connectionId: string, name: string, lastError: string) => {
      const site = seedDomain(name);
      seedLink(site, seedZone(connectionId, name), { lastError });
      return site;
    };
    const lost = link(id, 'a.com', 'access_lost');
    const missing = link(id, 'b.com', 'zone_missing');
    const failed = link(id, 'c.com', 'cloudflare_error');
    const elsewhere = link(other, 'd.com', 'access_lost');
    await saveCloudflareConnection(user, tokens());
    expect(linkOf(lost)).toMatchObject({ lastError: null, historyLoadedAt: NOW });
    expect(linkOf(missing)?.lastError).toBe('zone_missing');
    expect(linkOf(failed)?.lastError).toBe('cloudflare_error');
    expect(linkOf(elsewhere)?.lastError).toBe('access_lost');
  });

  it('never touches the connection of another user with the same login', async () => {
    const other = seedConnection({ userId: randomUUID(), cfUserId: `sub-1:${hashOf('')}` });
    const before = { ...connection(other) };
    expect(await saveCloudflareConnection(user, tokens())).not.toBe(other);
    expect(connection(other)).toEqual(before);
  });
});

describe('revokeAllApprovals', () => {
  beforeEach(() => {
    vi.stubEnv('CLOUDFLARE_OAUTH_CLIENT_ID', 'client-id');
    vi.stubEnv('CLOUDFLARE_OAUTH_CLIENT_SECRET', 'client-secret');
    vi.stubEnv('CLOUDFLARE_ANALYTICS_ENABLED', '1');
  });
  afterEach(() => void vi.unstubAllEnvs());

  it('revokes the active approvals of the user only, with the newest token of each', async () => {
    const refreshed = seedConnection();
    txState.failCommits = 2;
    await catchError(withCloudflareToken(refreshed, vi.fn()));
    const second = storedToken(seedConnection());
    seedConnection({ status: 'revoked' });
    seedConnection({ refreshTokenEnc: 'broken' });
    seedConnection({ userId: randomUUID() });
    await revokeAllApprovals(user);
    expect(cf.revokeToken.mock.calls.flat().sort()).toEqual(['refresh-secret-1', second].sort());
  });

  it('ends the rows under the lock before the revoke, so no refresh can follow', async () => {
    const id = seedConnection();
    let atRevoke: unknown;
    cf.revokeToken.mockImplementation(async () => {
      atRevoke = { status: connection(id)?.status, open: txState.open };
    });
    await revokeAllApprovals(user);
    expect(fakeDb.locks).toEqual([{ table: connections, strength: 'update' }]);
    expect(atRevoke).toEqual({ status: 'revoked', open: 0 });
    await expect(withCloudflareToken(id, vi.fn())).rejects.toThrow('Cloudflare grant revoked');
    expect(refreshes).toEqual([]);
  });

  it('revokes also while the switch is off: the privacy policy promises it', async () => {
    const id = seedConnection();
    const token = storedToken(id);
    vi.stubEnv('CLOUDFLARE_ANALYTICS_ENABLED', '0');
    await revokeAllApprovals(user);
    expect(cf.revokeToken.mock.calls).toEqual([[token]]);
  });

  it('does nothing without a Cloudflare client', async () => {
    const id = seedConnection();
    vi.stubEnv('CLOUDFLARE_OAUTH_CLIENT_ID', '');
    await revokeAllApprovals(user);
    expect(cf.revokeToken).not.toHaveBeenCalled();
    expect(connection(id)?.status).toBe('active');
  });
});

describe('refreshZonesAndLinks', () => {
  it('passes the limit of the pauses to the zone list', async () => {
    seedConnection();
    await refreshZonesAndLinks(user, BROWSER_READ);
    expect(cf.listZones).toHaveBeenLastCalledWith('access-secret-1', BROWSER_READ);
  });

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
    cf.listZones.mockResolvedValue([cfZone('example.com'), cfZone('second.com')]);

    await refreshZonesAndLinks(user);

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
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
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
    await refreshZonesAndLinks(user);
    expect(zoneRow(zone)?.listed).toBe(true);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('clears an old error of a connection without zones after an empty answer', async () => {
    const empty = seedConnection({ lastError: 'Cloudflare could not list the zones.' });
    const withZones = seedConnection({ lastError: 'Cloudflare could not list the zones.' });
    seedZone(withZones, 'example.com');
    await refreshZonesAndLinks(user);
    expect(connection(empty)?.lastError).toBeNull();
    // Here the empty answer is more likely a fault of Cloudflare.
    expect(connection(withZones)?.lastError).toBe('Cloudflare could not list the zones.');
  });

  it('moves the link of a gone zone to the parent zone that covers the site', async () => {
    const id = seedConnection();
    const site = seedDomain('www.blog.example.com');
    seedLink(site, seedZone(id, 'blog.example.com'));
    cf.listZones.mockResolvedValue([cfZone('example.com'), cfZone('com-example.com')]);
    await refreshZonesAndLinks(user);
    const parent = fakeDb.rows(zones).find((z) => z.name === 'example.com');
    expect(linkOf(site)).toMatchObject({
      zoneRowId: parent?.id,
      lastError: null,
      historyLoadedAt: NOW,
    });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('marks a zone that is gone, keeps the link and its rows, and clears the error later', async () => {
    const id = seedConnection();
    const zone = seedZone(id, 'example.com');
    const site = seedDomain('example.com');
    seedLink(site, zone);

    cf.listZones.mockResolvedValue([cfZone('other.com')]);
    await refreshZonesAndLinks(user);
    expect(zoneRow(zone)?.listed).toBe(false);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: 'zone_missing' });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
    expect(sourcesOf(aiBotPageDaily, site)).toEqual(BOTH);

    // A zone that is not listed gets no new link.
    const late = seedDomain('late.example.com');
    await refreshZonesAndLinks(user);
    expect(linkOf(late)).toBeUndefined();

    cf.listZones.mockResolvedValue([cfZone('other.com'), cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(zoneRow(zone)?.listed).toBe(true);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
  });

  it('keeps an error of the sync job on a link whose zone is listed', async () => {
    const id = seedConnection();
    const site = seedDomain('example.com');
    seedLink(site, seedZone(id, 'example.com'), { lastError: 'cloudflare_403' });
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)?.lastError).toBe('cloudflare_403');
  });

  it('does not move a link when a second connection brings the same zone', async () => {
    const newer = seedConnection({ createdAt: new Date('2026-12-10T00:00:00Z') });
    const zone = seedZone(newer, 'example.com');
    const site = seedDomain('blog.example.com');
    seedLink(site, zone);
    seedConnection({ createdAt: new Date('2026-12-01T00:00:00Z') });
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)?.zoneRowId).toBe(zone);
  });

  describe('a link that lost its access', () => {
    const lost = { lastError: 'access_lost' };
    const createdAt = (day: number) => ({ createdAt: new Date(Date.UTC(2026, 11, day)) });

    it.each([
      ['still lists the zone', [cfZone('example.com')]],
      ['lists no zone at all', []],
    ])('moves to another login when its own %s, and keeps the rows', async (_name, listed) => {
      const first = seedConnection(createdAt(1));
      const second = seedConnection(createdAt(2));
      const copy = seedZone(second, 'example.com');
      const site = seedDomain('blog.example.com');
      seedLink(site, seedZone(first, 'example.com'), lost);
      cf.listZones.mockResolvedValueOnce(listed).mockResolvedValue([cfZone('example.com')]);
      await refreshZonesAndLinks(user);
      expect(linkOf(site)).toMatchObject({
        zoneRowId: copy,
        lastError: null,
        historyLoadedAt: NOW,
      });
      expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
      expect(sourcesOf(aiBotPageDaily, site)).toEqual(BOTH);
    });

    it('takes the next older connection, then the newest, so it reaches the one that works', async () => {
      const [first, second, third] = [1, 2, 3].map((day) =>
        seedZone(seedConnection(createdAt(day)), 'example.com'),
      );
      const site = seedDomain('example.com');
      seedLink(site, second, lost);
      cf.listZones.mockResolvedValue([cfZone('example.com')]);
      const visited: unknown[] = [];
      for (let night = 0; night < 3; night++) {
        await refreshZonesAndLinks(user);
        visited.push(linkOf(site)?.zoneRowId);
        // The load of the night finds no access there either.
        Object.assign(linkOf(site)!, lost);
      }
      expect(visited).toEqual([first, third, second]);
    });

    it('reaches every connection also when all have the same age', async () => {
      const all = [1, 1, 1].map((day) => seedZone(seedConnection(createdAt(day)), 'example.com'));
      const site = seedDomain('example.com');
      seedLink(site, all[0], lost);
      cf.listZones.mockResolvedValue([cfZone('example.com')]);
      const visited = new Set<unknown>();
      for (let night = 0; night < 3; night++) {
        await refreshZonesAndLinks(user);
        visited.add(linkOf(site)?.zoneRowId);
        Object.assign(linkOf(site)!, lost);
      }
      expect(visited).toEqual(new Set(all));
    });

    it('stays when no other active connection lists a zone with this name', async () => {
      const zone = seedZone(seedConnection(), 'blog.example.com');
      seedZone(seedConnection(), 'example.com');
      seedZone(seedConnection({ status: 'revoked' }), 'blog.example.com');
      seedZone(seedConnection(), 'blog.example.com', { listed: false });
      const site = seedDomain('blog.example.com');
      seedLink(site, zone, lost);
      // The stored zones stay as they are.
      cf.listZones.mockResolvedValue([]);
      await refreshZonesAndLinks(user);
      expect(linkOf(site)).toMatchObject({ zoneRowId: zone, ...lost });
    });

    it('does not move for another error', async () => {
      const zone = seedZone(seedConnection(), 'example.com');
      seedZone(seedConnection(), 'example.com');
      const site = seedDomain('example.com');
      seedLink(site, zone, { lastError: 'cloudflare_error' });
      cf.listZones.mockResolvedValue([cfZone('example.com')]);
      await refreshZonesAndLinks(user);
      expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: 'cloudflare_error' });
    });
  });

  it('moves a link back from the parent zone when the closer zone is listed again', async () => {
    const id = seedConnection();
    const closer = seedZone(id, 'blog.example.com');
    const site = seedDomain('blog.example.com');
    seedLink(site, closer);
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(zoneRow(linkOf(site)?.zoneRowId as string)?.name).toBe('example.com');

    cf.listZones.mockResolvedValue([cfZone('example.com'), cfZone('blog.example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)).toMatchObject({ zoneRowId: closer, historyLoadedAt: NOW });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
    expect(sourcesOf(aiBotPageDaily, site)).toEqual(BOTH);
  });

  it('does not move a link to a closer zone of a revoked connection', async () => {
    const zone = seedZone(seedConnection(), 'example.com');
    seedZone(seedConnection({ status: 'revoked' }), 'blog.example.com');
    const site = seedDomain('blog.example.com');
    seedLink(site, zone);
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)?.zoneRowId).toBe(zone);
  });

  it('prefers a closer zone to a copy of the gone zone', async () => {
    const gone = seedZone(seedConnection({ status: 'revoked' }), 'example.com');
    seedConnection();
    const site = seedDomain('blog.example.com');
    seedLink(site, gone);
    cf.listZones.mockResolvedValue([cfZone('example.com'), cfZone('blog.example.com')]);
    await refreshZonesAndLinks(user);
    expect(zoneRow(linkOf(site)?.zoneRowId as string)?.name).toBe('blog.example.com');
  });

  it('moves the link of a gone zone to another connection with the same zone name', async () => {
    const first = seedConnection();
    const second = seedConnection();
    const gone = seedZone(first, 'example.com', { listed: false });
    const copy = seedZone(second, 'example.com');
    const site = seedDomain('example.com');
    seedLink(site, gone, { lastError: 'zone_missing' });
    cf.listZones.mockRejectedValue(new CloudflareApiError(503, 'Cloudflare API error 503'));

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
    cf.listZones.mockResolvedValue([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(linkOf(site)).toMatchObject({ zoneRowId: copy, historyLoadedAt: NOW });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
  });

  it('stores a zone once when Cloudflare lists it twice', async () => {
    seedConnection();
    cf.listZones.mockResolvedValue([cfZone('example.com'), cfZone('example.com', { plan: null })]);
    await refreshZonesAndLinks(user);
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
    cf.listZones.mockResolvedValue([cfZone('other.com')]);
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
    await refreshZonesAndLinks(user);
    expect(linkOf(site)).toMatchObject({ zoneRowId: zone, lastError: null });
    expect(linkOf(unlinked)).toBeUndefined();
    expect(cf.listZones).not.toHaveBeenCalled();
  });

  it('goes on with the other connections when one fails', async () => {
    const failing = seedConnection();
    const working = seedConnection();
    const site = seedDomain('example.com');
    cf.listZones
      .mockRejectedValueOnce(new CloudflareApiError(500, 'Cloudflare API error 500'))
      .mockResolvedValueOnce([cfZone('example.com')]);
    await refreshZonesAndLinks(user);
    expect(connection(failing)).toMatchObject({
      status: 'active',
      lastError: 'Cloudflare could not list the zones.',
    });
    expect(connection(working)?.lastError).toBeNull();
    expect(linkOf(site)).toBeDefined();
  });

  it('stores nothing for a connection that is disconnected during the listing', async () => {
    const id = seedConnection();
    cf.listZones.mockImplementation(async () => {
      await disconnectCloudflare(user, id);
      return [cfZone('example.com')];
    });
    await refreshZonesAndLinks(user);
    expect(fakeDb.rows(zones)).toEqual([]);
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
    expect(cf.revokeToken.mock.calls).toEqual([[token]]);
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

  it('moves a link to the parent zone of another connection', async () => {
    const id = seedConnection();
    const parent = seedZone(seedConnection(), 'example.com');
    const site = seedDomain('blog.example.com');
    seedLink(site, seedZone(id, 'blog.example.com'));
    await disconnectCloudflare(user, id);
    expect(linkOf(site)).toMatchObject({ zoneRowId: parent, historyLoadedAt: NOW });
    expect(sourcesOf(aiBotDaily, site)).toEqual(BOTH);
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
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });

  it('revokes also when another user is connected with the same login', async () => {
    const id = seedConnection({ cfUserId: 'sub-1:acc-1' });
    const token = storedToken(id);
    seedConnection({ userId: randomUUID(), cfUserId: 'sub-1:acc-9' });
    await disconnectCloudflare(user, id);
    expect(cf.revokeToken.mock.calls).toEqual([[token]]);
  });

  it('revokes the newest token when the last one was never stored', async () => {
    const id = seedConnection();
    txState.failCommits = 2;
    await catchError(withCloudflareToken(id, vi.fn()));
    await disconnectCloudflare(user, id);
    expect(cf.revokeToken.mock.calls).toEqual([['refresh-secret-1']]);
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
    expect(cf.revokeToken).not.toHaveBeenCalled();
  });
});
