import { describe, it, expect, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

/** What the connections cover: the counts of the callback and the list of the screen. */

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

import {
  NOW,
  seedConnection,
  seedDomain,
  seedLink,
  seedZone,
  useFakeCloudflare,
  user,
} from '../../tests/helpers/fakeCloudflare';
import { connectionSites, listCloudflareConnections } from './connections';

useFakeCloudflare();

describe('connectionSites', () => {
  it('counts the zones of the connection and the sites that are linked through it', async () => {
    const id = seedConnection();
    const zone = seedZone(id, 'example.com');
    seedZone(id, 'unused.com');
    const gone = seedZone(id, 'gone.com', { listed: false });
    seedLink(seedDomain('example.com'), zone);
    seedLink(seedDomain('blog.example.com', { pausedAt: NOW }), zone);
    seedLink(seedDomain('old.example.com', { archivedAt: NOW }), zone);
    seedLink(seedDomain('lost.example.com', { verificationStatus: 'failed' }), zone);
    seedLink(seedDomain('gone.com'), gone);
    seedLink(seedDomain('other.com'), seedZone(seedConnection(), 'other.com'));
    expect(await connectionSites(user, id)).toEqual({ zones: 2, linked: 2, already: 0, paused: 1 });
  });

  it('counts apart the sites that it covers and that another active connection links', async () => {
    const id = seedConnection();
    seedZone(id, 'example.com');
    seedZone(id, 'ended.com');
    const first = seedConnection();
    seedLink(seedDomain('example.com'), seedZone(first, 'example.com'));
    seedLink(seedDomain('blog.example.com'), seedZone(first, 'blog.example.com'));
    seedLink(seedDomain('ended.com'), seedZone(seedConnection({ status: 'revoked' }), 'ended.com'));
    expect(await connectionSites(user, id)).toEqual({ zones: 2, linked: 0, already: 2, paused: 0 });
  });

  it('does not count a site elsewhere when its other link lost the access', async () => {
    const id = seedConnection();
    seedZone(id, 'example.com');
    const site = seedDomain('example.com', { pausedAt: NOW });
    seedLink(site, seedZone(seedConnection(), 'example.com'), { lastError: 'access_lost' });
    expect(await connectionSites(user, id)).toEqual({ zones: 1, linked: 0, already: 0, paused: 1 });
  });

  it('counts the paused sites that it covers, only verified and live ones', async () => {
    const id = seedConnection();
    seedZone(id, 'example.com');
    seedDomain('example.com', { pausedAt: NOW });
    seedDomain('blog.example.com', { pausedAt: NOW });
    seedDomain('other.com', { pausedAt: NOW });
    seedDomain('old.example.com', { pausedAt: NOW, archivedAt: NOW });
    seedDomain('new.example.com', { pausedAt: NOW, verificationStatus: 'pending' });
    expect(await connectionSites(user, id)).toEqual({ zones: 1, linked: 0, already: 0, paused: 2 });
  });

  it('is empty for the connection of another user', async () => {
    const id = seedConnection({ userId: randomUUID() });
    seedZone(id, 'example.com', { userId: randomUUID() });
    expect(await connectionSites(user, id)).toEqual({ zones: 0, linked: 0, already: 0, paused: 0 });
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
