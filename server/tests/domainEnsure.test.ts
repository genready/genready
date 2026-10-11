import { describe, it, expect, vi, beforeEach } from 'vitest';

// db.select / insert / update are chainable fakes. Each select call takes the
// next queued result, in call order: the account's domains, then (only when a
// new row is needed) the verified holder lookup.
const h = vi.hoisted(() => {
  const state = {
    selectQueue: [] as unknown[][],
    inserted: [] as unknown[],
    insertReturn: [] as unknown[],
    updates: [] as unknown[],
  };
  const db = {
    select: vi.fn(() => {
      const rows = state.selectQueue.shift() ?? [];
      const afterWhere = Object.assign(Promise.resolve(rows), {
        limit: () => Promise.resolve(rows),
      });
      return { from: () => ({ where: () => afterWhere }) };
    }),
    insert: vi.fn(() => ({
      values: (v: unknown) => {
        state.inserted.push(v);
        const returning = () => Promise.resolve(state.insertReturn);
        return { returning, onConflictDoNothing: () => ({ returning }) };
      },
    })),
    update: vi.fn(() => ({
      set: (v: unknown) => {
        state.updates.push(v);
        return { where: () => Promise.resolve() };
      },
    })),
  };
  return { state, db };
});

vi.mock('../db', () => ({ db: h.db }));

import { ensureDomainForUser } from '../services/domainService';

beforeEach(() => {
  h.state.selectQueue = [];
  h.state.inserted = [];
  h.state.insertReturn = [];
  h.state.updates = [];
  vi.clearAllMocks();
});

describe('ensureDomainForUser', () => {
  it('returns the existing row for the same site, www or not', async () => {
    h.state.selectQueue = [[{ id: 'd1', hostname: 'example.com' }]];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'free',
      hostname: 'www.example.com',
    });
    expect(r).toEqual({ ok: true, domain: expect.objectContaining({ id: 'd1' }), created: false });
    expect(h.db.insert).not.toHaveBeenCalled();
    expect(h.state.updates).toEqual([]);
  });

  it('labels an existing row when the WordPress plugin connects to it', async () => {
    h.state.selectQueue = [[{ id: 'd1', hostname: 'example.com' }]];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'free',
      hostname: 'example.com',
      connectedVia: 'wordpress',
      pluginVersion: '1.2.3',
    });
    expect(r).toMatchObject({ ok: true, created: false });
    expect(h.state.updates).toEqual([
      expect.objectContaining({ connectedVia: 'wordpress', pluginVersion: '1.2.3' }),
    ]);
  });

  it('sets the white-label client name when the plugin connects with one', async () => {
    h.state.selectQueue = [
      [{ id: 'd1', hostname: 'example.com', displayName: 'Old', clientName: null }],
    ];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'free',
      hostname: 'example.com',
      clientName: '  Client A  ',
      connectedVia: 'wordpress',
      pluginVersion: '1.2.3',
    });
    expect(r).toMatchObject({
      ok: true,
      created: false,
      domain: { displayName: 'Old', clientName: 'Client A' },
    });
    // One update carries both the WordPress label and the client name.
    expect(h.state.updates).toEqual([
      expect.objectContaining({
        connectedVia: 'wordpress',
        pluginVersion: '1.2.3',
        clientName: 'Client A',
      }),
    ]);
    expect(h.state.updates[0]).not.toHaveProperty('displayName');
  });

  it('caps the client name at 120 characters', async () => {
    h.state.selectQueue = [[{ id: 'd1', hostname: 'example.com', clientName: null }]];
    await ensureDomainForUser({
      userId: 'u1',
      plan: 'free',
      hostname: 'example.com',
      clientName: 'x'.repeat(200),
      connectedVia: 'wordpress',
    });
    expect((h.state.updates[0] as { clientName: string }).clientName).toHaveLength(120);
  });

  it('never clears an existing client name with an empty field', async () => {
    h.state.selectQueue = [
      [{ id: 'd1', hostname: 'example.com', displayName: 'Old', clientName: 'Kept' }],
    ];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'free',
      hostname: 'example.com',
      clientName: '   ',
      connectedVia: 'wordpress',
    });
    expect(r).toMatchObject({ ok: true, domain: { displayName: 'Old', clientName: 'Kept' } });
    expect(h.state.updates).toHaveLength(1);
    expect(h.state.updates[0]).not.toHaveProperty('clientName');
    expect(h.state.updates[0]).not.toHaveProperty('displayName');
  });

  it('does not rename an existing row for a plain web add', async () => {
    h.state.selectQueue = [[{ id: 'd1', hostname: 'example.com', displayName: 'Old' }]];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'free',
      hostname: 'example.com',
      displayName: 'New',
    });
    expect(r).toMatchObject({ ok: true, created: false, domain: { displayName: 'Old' } });
    expect(h.state.updates).toEqual([]);
  });

  it('refuses a new site past the plan limit', async () => {
    h.state.selectQueue = [[{ id: 'd1', hostname: 'a.com' }]];
    const r = await ensureDomainForUser({ userId: 'u1', plan: 'free', hostname: 'b.com' });
    expect(r).toEqual({ ok: false, reason: 'limit_reached', plan: 'free' });
    expect(h.db.insert).not.toHaveBeenCalled();
  });

  it('refuses a site another account verified', async () => {
    h.state.selectQueue = [[], [{ userId: 'someone-else' }]];
    const r = await ensureDomainForUser({ userId: 'u1', plan: 'pro', hostname: 'c.com' });
    expect(r).toEqual({ ok: false, reason: 'verified_elsewhere' });
    expect(h.db.insert).not.toHaveBeenCalled();
  });

  it('refuses an invalid hostname', async () => {
    h.state.selectQueue = [[]];
    const r = await ensureDomainForUser({ userId: 'u1', plan: 'pro', hostname: 'not a domain' });
    expect(r).toEqual({ ok: false, reason: 'invalid_hostname' });
  });

  it('creates the row with the WordPress label', async () => {
    h.state.selectQueue = [[], []];
    h.state.insertReturn = [{ id: 'd2', hostname: 'c.com' }];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'pro',
      hostname: 'c.com',
      clientName: 'Client C',
      connectedVia: 'wordpress',
      pluginVersion: '1.0.0',
    });
    expect(r).toMatchObject({ ok: true, created: true, domain: { id: 'd2' } });
    // The client name is the white-label PDF name; the display name stays the hostname.
    expect(h.state.inserted).toEqual([
      expect.objectContaining({
        userId: 'u1',
        hostname: 'c.com',
        displayName: 'c.com',
        clientName: 'Client C',
      }),
    ]);
    expect(h.state.updates).toEqual([
      expect.objectContaining({ connectedVia: 'wordpress', pluginVersion: '1.0.0' }),
    ]);
  });

  it('creates a plain web row without the WordPress label', async () => {
    h.state.selectQueue = [[], []];
    h.state.insertReturn = [{ id: 'd3', hostname: 'd.com' }];
    const r = await ensureDomainForUser({ userId: 'u1', plan: 'pro', hostname: 'd.com' });
    expect(r).toMatchObject({ ok: true, created: true });
    expect(h.state.updates).toEqual([]);
  });
});
