import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

/** The access and refresh tokens of a connection, on the fakes of `fakeCloudflare`. */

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
  KEY,
  NOW,
  catchError,
  cf,
  connection,
  db,
  linkOf,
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
import { aiBotDaily, aiBotPageDaily } from '@shared/schemas/aiBots';
import { encryptSecret } from '../../lib/crypto';
import { CloudflareApiError, CloudflareGrantRevokedError } from './cloudflareClient';
import { disconnectCloudflare } from './connections';
import { CloudflareConnectionNotFoundError, withCloudflareToken } from './connectionTokens';

useFakeCloudflare();

describe('withCloudflareToken', () => {
  it('stores the new refresh token before fn runs, and runs fn outside the transaction', async () => {
    const id = seedConnection();
    const seen = await withCloudflareToken(id, async (accessToken) => ({
      accessToken,
      stored: storedToken(id),
      open: txState.open,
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
    cf.refreshTokens.mockResolvedValue({
      accessToken: 'access-secret-x',
      refreshToken: null,
      expiresInS: HOUR_S,
    });
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-x');
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-x');
    expect(connection(id)?.refreshTokenEnc).toBe(before);
    expect(cf.refreshTokens).toHaveBeenCalledTimes(1);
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
    valid.clear();
    valid.add('refresh-secret-other');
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
    txState.afterRollback = () => {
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
    cf.refreshTokens.mockRejectedValue(new CloudflareApiError(0, 'Cloudflare request timed out'));
    await expect(withCloudflareToken(id, vi.fn())).rejects.toBeInstanceOf(CloudflareApiError);
    expect(connection(id)).toEqual(before);
  });

  it('stores the new token again when the commit fails, without a second refresh', async () => {
    const id = seedConnection();
    txState.failCommits = 1;
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-1');
    expect(refreshes).toHaveLength(1);
    expect(storedToken(id)).toBe('refresh-secret-1');
  });

  it('does not refresh again when the commit worked but its answer was lost', async () => {
    const id = seedConnection();
    txState.loseAnswer = true;
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-1');
    expect(refreshes).toHaveLength(1);
    expect(storedToken(id)).toBe('refresh-secret-1');
  });

  it('does not run fn while the new token is not stored, and a later call recovers', async () => {
    const id = seedConnection();
    const first = storedToken(id);
    txState.failCommits = 2;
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
    txState.failCommits = 2;
    await catchError(withCloudflareToken(id, vi.fn()));
    vi.setSystemTime(NOW.getTime() + 2 * HOUR_S * 1000);

    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
    expect(refreshes[1]).toBe('refresh-secret-1');
    expect(storedToken(id)).toBe('refresh-secret-2');
  });

  it('does not leak the encrypted token of a failed write', async () => {
    const id = seedConnection();
    const update = vi.spyOn(fakeDb.db, 'update');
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

  it.each([401, 403])('refreshes on the next call after Cloudflare answers %i', async (status) => {
    const id = seedConnection();
    const refused = new CloudflareApiError(status, `Cloudflare API error ${status}`);
    const fn = vi.fn().mockRejectedValue(refused);
    await expect(withCloudflareToken(id, fn)).rejects.toBe(refused);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(refreshes).toHaveLength(1);
    expect(connection(id)?.status).toBe('active');

    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
  });

  it('finds a grant that the customer ended on the call after a 401', async () => {
    const id = seedConnection();
    await withCloudflareToken(id, async () => undefined);
    valid.clear();
    const refused = new CloudflareApiError(401, 'Cloudflare API error 401');
    await catchError(withCloudflareToken(id, vi.fn().mockRejectedValue(refused)));
    await expect(withCloudflareToken(id, vi.fn())).rejects.toBeInstanceOf(
      CloudflareGrantRevokedError,
    );
    expect(connection(id)?.status).toBe('revoked');
  });

  it.each([
    ['a server error', new CloudflareApiError(500, 'Cloudflare API error 500')],
    ['a timeout', new CloudflareApiError(0, 'Cloudflare request timed out')],
    ['another error', new Error('other')],
  ])('keeps the access token after %s', async (_case, error) => {
    const id = seedConnection();
    await expect(withCloudflareToken(id, vi.fn().mockRejectedValue(error))).rejects.toBe(error);
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-1');
  });

  it('keeps a newer access token when an old one is refused', async () => {
    const id = seedConnection();
    await catchError(
      withCloudflareToken(id, async () => {
        // The token expires during the call, and another call gets the next one.
        vi.setSystemTime(NOW.getTime() + HOUR_S * 1000);
        await withCloudflareToken(id, async () => undefined);
        throw new CloudflareApiError(401, 'Cloudflare API error 401');
      }),
    );
    expect(await withCloudflareToken(id, async (t) => t)).toBe('access-secret-2');
    expect(refreshes).toHaveLength(2);
  });

  it('throws not found for an unknown connection', async () => {
    await expect(withCloudflareToken(randomUUID(), vi.fn())).rejects.toBeInstanceOf(
      CloudflareConnectionNotFoundError,
    );
    expect(cf.refreshTokens).not.toHaveBeenCalled();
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
