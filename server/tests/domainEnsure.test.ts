import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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
  return { state, db, linkSoon: vi.fn() };
});

vi.mock('../db', () => ({ db: h.db }));
vi.mock('../services/aiBots/linkSoon', () => ({ linkCloudflareSoon: h.linkSoon }));

import { ensureDomainForUser, runVerification } from '../services/domainService';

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
      trialEndsAt: null,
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
      trialEndsAt: null,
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

  it('leaves the display and white-label names alone when the plugin connects', async () => {
    // The white-label client name is set in the PDF download dialog, not here.
    h.state.selectQueue = [
      [{ id: 'd1', hostname: 'example.com', displayName: 'Old', clientName: 'Kept' }],
    ];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'free',
      hostname: 'example.com',
      connectedVia: 'wordpress',
      pluginVersion: '1.2.3',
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
      trialEndsAt: null,
      plan: 'free',
      hostname: 'example.com',
      displayName: 'New',
    });
    expect(r).toMatchObject({ ok: true, created: false, domain: { displayName: 'Old' } });
    expect(h.state.updates).toEqual([]);
  });

  it('refuses a new site past the plan limit', async () => {
    h.state.selectQueue = [[{ id: 'd1', hostname: 'a.com' }]];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'free',
      hostname: 'b.com',
    });
    expect(r).toEqual({
      ok: false,
      reason: 'limit_reached',
      plan: 'free',
      limit: 1,
      trial: false,
      trialEndsAt: null,
    });
    expect(h.db.insert).not.toHaveBeenCalled();
  });

  // A downgrade can leave more sites than the new plan allows. They stay;
  // only a new site is refused.
  it('keeps the sites of an account over its limit and refuses a new one', async () => {
    h.state.selectQueue = [
      [
        { id: 'd1', hostname: 'a.com' },
        { id: 'd2', hostname: 'b.com' },
      ],
    ];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'free',
      hostname: 'c.com',
    });
    expect(r).toEqual({
      ok: false,
      reason: 'limit_reached',
      plan: 'free',
      limit: 1,
      trial: false,
      trialEndsAt: null,
    });
    expect(h.db.insert).not.toHaveBeenCalled();
    expect(h.state.updates).toEqual([]);
  });

  it('refuses a site another account verified', async () => {
    h.state.selectQueue = [[], [{ userId: 'someone-else' }]];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'pro',
      hostname: 'c.com',
    });
    expect(r).toEqual({ ok: false, reason: 'verified_elsewhere' });
    expect(h.db.insert).not.toHaveBeenCalled();
  });

  it('refuses an invalid hostname', async () => {
    h.state.selectQueue = [[]];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'pro',
      hostname: 'not a domain',
    });
    expect(r).toEqual({ ok: false, reason: 'invalid_hostname' });
  });

  it('creates the row with the WordPress label', async () => {
    h.state.selectQueue = [[], []];
    h.state.insertReturn = [{ id: 'd2', hostname: 'c.com' }];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'pro',
      hostname: 'c.com',
      connectedVia: 'wordpress',
      pluginVersion: '1.0.0',
    });
    expect(r).toMatchObject({ ok: true, created: true, domain: { id: 'd2' } });
    // The display name stays the hostname, and no white-label name is set.
    expect(h.state.inserted).toEqual([
      expect.objectContaining({ userId: 'u1', hostname: 'c.com', displayName: 'c.com' }),
    ]);
    expect(h.state.inserted[0]).not.toHaveProperty('clientName');
    expect(h.state.updates).toEqual([
      expect.objectContaining({ connectedVia: 'wordpress', pluginVersion: '1.0.0' }),
    ]);
  });

  it('creates a plain web row without the WordPress label', async () => {
    h.state.selectQueue = [[], []];
    h.state.insertReturn = [{ id: 'd3', hostname: 'd.com' }];
    const r = await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'pro',
      hostname: 'd.com',
    });
    expect(r).toMatchObject({ ok: true, created: true });
    expect(h.state.updates).toEqual([]);
  });

  it('counts only unpaused sites toward the limit', async () => {
    // pro1 holds 1 site. The one site of the account is paused, so a new one fits.
    h.state.selectQueue = [[{ id: 'd1', hostname: 'a.com', pausedAt: new Date() }], []];
    h.state.insertReturn = [{ id: 'd2', hostname: 'b.com' }];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'pro1',
      trialEndsAt: null,
      hostname: 'b.com',
    });
    expect(r).toMatchObject({ ok: true, created: true });
  });

  it('refuses a new site when the unpaused sites fill the plan', async () => {
    h.state.selectQueue = [
      [
        { id: 'd1', hostname: 'a.com', pausedAt: new Date() },
        { id: 'd2', hostname: 'b.com', pausedAt: null },
      ],
    ];
    const r = await ensureDomainForUser({
      userId: 'u1',
      plan: 'pro1',
      trialEndsAt: null,
      hostname: 'c.com',
    });
    expect(r).toEqual({
      ok: false,
      reason: 'limit_reached',
      plan: 'pro1',
      limit: 1,
      trial: false,
      trialEndsAt: null,
    });
  });

  it('applies the agency trial cap when adding a site', async () => {
    const live = Array.from({ length: 10 }, (_, i) => ({
      id: `d${i}`,
      hostname: `s${i}.com`,
      pausedAt: null,
    }));
    h.state.selectQueue = [live];
    const trialEnd = new Date(Date.now() + 86_400_000);
    const inTrial = await ensureDomainForUser({
      userId: 'u1',
      plan: 'agency25',
      trialEndsAt: trialEnd,
      hostname: 'new.com',
    });
    // The refusal says the cap is the trial cap, and when the trial ends.
    expect(inTrial).toEqual({
      ok: false,
      reason: 'limit_reached',
      plan: 'agency25',
      limit: 10,
      trial: true,
      trialEndsAt: trialEnd,
    });

    // After the trial the plan limit of 25 sites applies.
    h.state.selectQueue = [live, []];
    h.state.insertReturn = [{ id: 'dn', hostname: 'new.com' }];
    const after = await ensureDomainForUser({
      userId: 'u1',
      plan: 'agency25',
      trialEndsAt: new Date(Date.now() - 86_400_000),
      hostname: 'new.com',
    });
    expect(after).toMatchObject({ ok: true, created: true });
  });
});

describe('ensureDomainForUser: is the new site verified', () => {
  afterEach(() => vi.unstubAllEnvs());
  const add = async (selfHosted: string) => {
    vi.stubEnv('SELF_HOSTED', selfHosted);
    h.state.selectQueue = [[], []];
    h.state.insertReturn = [{ id: 'd1', hostname: 'example.com' }];
    await ensureDomainForUser({
      userId: 'u1',
      trialEndsAt: null,
      plan: 'selfhost',
      hostname: 'example.com',
    });
    return h.state.inserted[0] as Record<string, unknown>;
  };

  it('yes in a self-hosted copy, with no method, so no job checks it again', async () => {
    const row = await add('1');
    expect(row.verificationStatus).toBe('verified');
    expect(row.verifiedAt).toBeInstanceOf(Date);
    expect(row.verificationMethod).toBeUndefined();
    // As after every other step that makes a site verified.
    expect(h.linkSoon.mock.calls).toEqual([['u1']]);
  });

  it('no in the cloud', async () => {
    const row = await add('0');
    expect(row).not.toHaveProperty('verificationStatus');
    expect(row).not.toHaveProperty('verifiedAt');
    expect(h.linkSoon).not.toHaveBeenCalled();
  });
});

describe('runVerification in a self-hosted copy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each(['meta', 'search_console'] as const)(
    'makes a site verified without a request to it (%s)',
    async (method) => {
      vi.stubEnv('SELF_HOSTED', '1');
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const site = { id: 'd1', userId: 'u1', hostname: 'example.com', verificationToken: 't' };
      const result = await runVerification(site as never, method);
      vi.unstubAllGlobals();
      expect(result.status).toBe('verified');
      expect(h.state.updates).toEqual([
        expect.objectContaining({ verificationStatus: 'verified', verificationMethod: null }),
      ]);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );
});
