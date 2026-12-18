import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileSaveBody } from '../../../shared/aiVisibilityTypes';

/** The decisions of profile.ts on a mocked pool. The SQL is proven in server/tests/aiTrackingProfile.db.test.ts. */
const h = vi.hoisted(() => {
  const query = vi.fn();
  return {
    query,
    connect: vi.fn(async () => ({ query, release: vi.fn() })),
    getSpendStatus: vi.fn(),
    createRunsForDay: vi.fn(),
    checkStart: vi.fn(),
  };
});
vi.mock('../../db', () => ({ pool: { query: h.query, connect: h.connect }, db: {} }));
vi.mock('./spend', async (original) => ({
  ...(await original<typeof import('./spend')>()),
  getSpendStatus: h.getSpendStatus,
}));
vi.mock('./queue', async (original) => ({
  ...(await original<typeof import('./queue')>()),
  createRunsForDay: h.createRunsForDay,
}));

vi.mock('./activations', () => ({ checkStart: h.checkStart }));

import { activateWaitingProfiles, ProfileSaveError, saveProfile } from './profile';

const NOW = new Date('2026-12-14T10:00:00Z'); // a Monday
const stored = (id: string, text: string, over: Record<string, unknown> = {}) => ({
  id,
  text,
  search_query: `q ${text}`,
  group: 'topic',
  branded: false,
  source: 'site_content',
  ...over,
});
const prompt = (text: string, over: Partial<ProfileSaveBody['prompts'][number]> = {}) => ({
  text,
  searchQuery: `q ${text}`,
  group: 'topic' as const,
  source: 'user' as const,
  ...over,
});
const body = (prompts: ProfileSaveBody['prompts'], brandNames = ['GenReady']): ProfileSaveBody => ({
  brandNames,
  country: 'BG',
  language: 'bg',
  prompts,
});

interface World {
  owner?: Record<string, unknown> | null;
  status?: string;
  active?: ReturnType<typeof stored>[];
}
function database({ owner, status = 'draft', active = [] }: World = {}) {
  const domain = { verification_status: 'verified', plan: 'pro', role: 'user', ...owner };
  h.query.mockImplementation(async (text: string) => {
    if (text.includes('FROM domains')) return { rows: owner === null ? [] : [domain] };
    if (text.includes('FOR UPDATE')) return { rows: [{ status, schedule: 'mwf' }] };
    if (text.includes('FROM ai_tracking_prompts')) return { rows: active };
    return { rows: [], rowCount: 0 };
  });
}
const params = (part: string) =>
  h.query.mock.calls.find(([text]) => String(text).includes(part))?.[1] as unknown[] | undefined;
const statements = () => h.query.mock.calls.map(([text]) => String(text).trim().split(/\s/)[0]);
/** The rows of the insert: text, search query, group, branded, source. */
const inserted = () => {
  const p = params('INSERT INTO ai_tracking_prompts');
  if (!p) return [];
  const columns = p.slice(1, 6) as unknown[][];
  return columns[0].map((_, i) => columns.map((column) => column[i]));
};
const save = (b: ProfileSaveBody) => saveProfile('u1', 'd1', b, NOW);
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const mock of [h.query, h.getSpendStatus, h.createRunsForDay, h.checkStart]) {
    mock.mockReset();
  }
  h.checkStart.mockResolvedValue({ allowed: true, firstDay: true });
  h.getSpendStatus.mockResolvedValue({ level: 'ok', usedUsd: 0, capUsd: 100 });
  h.createRunsForDay.mockResolvedValue(4);
  database();
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => errors.mockRestore());

describe('saveProfile', () => {
  it('saveProfile retires an edited prompt and inserts a new row', async () => {
    database({ status: 'active', active: [stored('p1', 'one'), stored('p2', 'two')] });
    const out = await save(
      body([prompt('one', { id: 'p1' }), prompt('two, edited', { id: 'p2' })]),
    );
    expect(out).toEqual({ status: 'active', activated: false });
    expect(params('SET retired_at')).toEqual(['d1', ['p1'], NOW]);
    expect(inserted()).toEqual([['two, edited', 'q two, edited', 'topic', false, 'user']]);
    expect(h.createRunsForDay).not.toHaveBeenCalled();
  });

  it('a kept prompt whose branded flag changes becomes a new row with its stored source', async () => {
    database({ status: 'active', active: [stored('p1', 'Is Acme good?')] });
    await save(body([prompt('Is Acme good?', { id: 'p1' })], ['Acme']));
    expect(params('SET retired_at')).toEqual(['d1', [], NOW]);
    expect(inserted()).toEqual([
      ['Is Acme good?', 'q Is Acme good?', 'branded', true, 'site_content'],
    ]);
  });

  it('a duplicate in another case is saved once, and the stored row wins', async () => {
    database({ status: 'active', active: [stored('p1', 'one')] });
    await save(body([prompt('ONE'), prompt('one', { id: 'p1' }), prompt('New'), prompt('NEW')]));
    expect(params('SET retired_at')).toEqual(['d1', ['p1'], NOW]);
    expect(inserted().map(([text]) => text)).toEqual(['New']);
  });

  it('saveProfile on first activation creates the runs for today', async () => {
    const out = await save(body([prompt('one')]));
    expect(out).toEqual({ status: 'active', activated: true });
    expect(h.createRunsForDay).toHaveBeenCalledTimes(1);
    expect(h.createRunsForDay.mock.calls[0].slice(0, 3)).toEqual(['d1', '2026-12-14', 'track']);
    expect(params("SET status = 'active'")).toEqual(['d1', '2026-12-16', NOW]);
    expect(statements().at(-1)).toBe('COMMIT');
  });

  it('checks the start limit of the owner in the transaction', async () => {
    await save(body([prompt('one')]));
    expect(h.checkStart).toHaveBeenCalledTimes(1);
    const [client, owner, domainId, now] = h.checkStart.mock.calls[0];
    expect(client).toHaveProperty('query');
    expect(owner).toEqual({ userId: 'u1', plan: 'pro', role: 'user' });
    expect([domainId, now]).toEqual(['d1', NOW]);
  });

  it('at the start limit the save keeps the draft and creates no runs', async () => {
    h.checkStart.mockResolvedValue({ allowed: false, nextStart: '2027-01-02' });
    expect(await save(body([prompt('one')]))).toEqual({ status: 'draft', activated: false });
    expect(inserted()).toHaveLength(1);
    expect(params("SET status = 'active'")).toBeUndefined();
    expect(h.createRunsForDay).not.toHaveBeenCalled();
    expect(statements().at(-1)).toBe('COMMIT');
  });

  it('the same site again starts without the runs of the first day', async () => {
    h.checkStart.mockResolvedValue({ allowed: true, firstDay: false });
    expect(await save(body([prompt('one')]))).toEqual({ status: 'active', activated: true });
    expect(params("SET status = 'active'")).toEqual(['d1', '2026-12-16', NOW]);
    expect(h.createRunsForDay).not.toHaveBeenCalled();
  });

  it('an active profile does not check the start limit', async () => {
    database({ status: 'active' });
    await save(body([prompt('one')]));
    expect(h.checkStart).not.toHaveBeenCalled();
  });

  it('a failed insert of the first runs leaves nothing behind', async () => {
    h.createRunsForDay.mockRejectedValue(new Error('no connection'));
    await expect(save(body([prompt('one')]))).rejects.toThrow('no connection');
    expect(statements()).toContain('ROLLBACK');
    expect(statements()).not.toContain('COMMIT');
  });

  it('saveProfile at high spend keeps the profile as draft', async () => {
    h.getSpendStatus.mockResolvedValue({ level: 'high', usedUsd: 90, capUsd: 100 });
    expect(await save(body([prompt('one')]))).toEqual({ status: 'draft', activated: false });
    expect(inserted()).toHaveLength(1);
    expect(h.createRunsForDay).not.toHaveBeenCalled();
    expect(statements().at(-1)).toBe('COMMIT');
  });

  it('a spend that cannot be read keeps the draft, and the save still works', async () => {
    h.getSpendStatus.mockRejectedValue(new Error('down'));
    expect(await save(body([prompt('one')]))).toEqual({ status: 'draft', activated: false });
    expect(statements().at(-1)).toBe('COMMIT');
  });

  it.each([
    ['an unverified domain', { verification_status: 'failed' }],
    ['an owner without the feature', { plan: 'free' }],
  ])('%s waits as draft', async (_name, owner) => {
    database({ owner });
    expect(await save(body([prompt('one')]))).toEqual({ status: 'draft', activated: false });
  });

  it('6 branded prompts are refused and nothing is written', async () => {
    const six = Array.from({ length: 6 }, (_, i) => prompt(`Is GenReady good ${i}?`));
    const failure = await save(body(six)).catch((e) => e);
    expect(failure).toBeInstanceOf(ProfileSaveError);
    expect(failure.code).toBe('TOO_MANY_BRANDED');
    expect(statements()).not.toContain('COMMIT');
    expect(inserted()).toEqual([]);
  });

  it('a domain of another user is NOT_FOUND', async () => {
    database({ owner: null });
    await expect(save(body([prompt('one')]))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(statements()).not.toContain('INSERT');
  });
});

describe('activateWaitingProfiles', () => {
  const waiting = (rows: unknown[]) =>
    h.query.mockImplementation(async (text: string) => {
      if (text.includes('FOR UPDATE')) {
        return { rows: [{ schedule: 'mwf', user_id: 'u1', plan: 'pro', role: 'user' }] };
      }
      if (text.includes('FROM ai_tracking_profiles')) return { rows };
      return { rows: [], rowCount: 1 };
    });

  it('does not read the spend when no profile waits', async () => {
    waiting([]);
    expect(await activateWaitingProfiles(NOW)).toBe(0);
    expect(h.getSpendStatus).not.toHaveBeenCalled();
  });

  it('a profile at the start limit waits', async () => {
    waiting([
      { domain_id: 'd1', plan: 'pro', role: 'user' },
      { domain_id: 'd2', plan: 'pro', role: 'user' },
    ]);
    h.checkStart
      .mockResolvedValueOnce({ allowed: false, nextStart: '2027-01-02' })
      .mockResolvedValueOnce({ allowed: true, firstDay: true });
    expect(await activateWaitingProfiles(NOW)).toBe(1);
    expect(h.createRunsForDay.mock.calls.map(([id]) => id)).toEqual(['d2']);
    expect(h.checkStart.mock.calls[0][1]).toEqual({ userId: 'u1', plan: 'pro', role: 'user' });
  });

  it('one failed profile does not stop the others', async () => {
    waiting([
      { domain_id: 'd1', plan: 'pro', role: 'user' },
      { domain_id: 'd2', plan: 'free', role: 'user' },
      { domain_id: 'd3', plan: 'pro', role: 'user' },
    ]);
    h.createRunsForDay.mockRejectedValueOnce(new Error('broken'));
    expect(await activateWaitingProfiles(NOW)).toBe(1);
    expect(h.createRunsForDay.mock.calls.map(([id]) => id)).toEqual(['d1', 'd3']);
    expect(errors.mock.calls.join(' ')).toContain('d1');
    expect(errors.mock.calls.join(' ')).not.toContain('broken');
  });
});
