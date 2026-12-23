import { describe, expect, it, vi, beforeEach } from 'vitest';

const m = vi.hoisted(() => ({
  getOverview: vi.fn(),
  getGapList: vi.fn(),
  getBrief: vi.fn(),
}));

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));
vi.mock('../services/aiTracking/views', () => ({ getOverview: m.getOverview }));
vi.mock('../services/aiGaps/briefs', () => ({ getGapList: m.getGapList, getBrief: m.getBrief }));

import type { Account } from './account';
import { clientBrief, clientGapList, clientVisibility, portalHeader } from './clientPortal';

const NOW = new Date('2026-12-22T12:00:00Z');

function account(owner: Partial<Express.User> = {}): Account {
  const user = { id: 'owner-1', name: 'Agency Person', plan: 'agency25', ...owner } as Express.User;
  return {
    actorId: 'client-user',
    ownerId: 'owner-1',
    role: 'client',
    plan: 'agency25',
    clientId: 'client-1',
    owner: user,
    off: false,
  } as Account;
}

beforeEach(() => vi.clearAllMocks());

describe('clientVisibility', () => {
  it('keeps only state, latestWeek, series, markers and topSources', async () => {
    m.getOverview.mockResolvedValue({
      state: 'active',
      capacity: 'ok',
      nextCheck: '2026-12-23',
      latestWeek: { weekStart: '2026-12-21' },
      series: [{ weekStart: '2026-12-21' }],
      markers: [{ date: '2026-12-20', fixes: [] }],
      promptChanges: ['2026-12-01'],
      topSources: [{ host: 'example.com', count: 2 }],
      searchConsoleAvailable: true,
      progress: { done: 1, total: 2, eta: { kind: 'none' } },
      startLimit: { limit: 3, nextStart: '2027-01-01' },
    });
    const view = await clientVisibility(account(), 'site-1', '6m');
    expect(Object.keys(view).sort()).toEqual([
      'latestWeek',
      'markers',
      'series',
      'state',
      'topSources',
    ]);
    expect(m.getOverview).toHaveBeenCalledWith('owner-1', 'site-1', '6m');
  });
});

describe('clientGapList', () => {
  it('has no briefsLeft and no monthLabel', async () => {
    m.getGapList.mockResolvedValue({
      weekStart: '2026-12-21',
      builtAt: null,
      places: [],
      briefsLeft: 3,
      monthLabel: 'December',
      briefs: [],
    });
    const list = await clientGapList('site-1', NOW);
    expect(list).toEqual({ weekStart: '2026-12-21', builtAt: null, places: [], briefs: [] });
    expect('briefsLeft' in list).toBe(false);
    expect('monthLabel' in list).toBe(false);
  });
});

describe('clientBrief', () => {
  it('reads the brief of the domain and returns null for a miss', async () => {
    m.getBrief.mockResolvedValueOnce(null);
    expect(await clientBrief('site-1', 'brief-1', NOW)).toBeNull();
    expect(m.getBrief).toHaveBeenCalledWith('site-1', 'brief-1', NOW);
  });
});

describe('portalHeader', () => {
  it('shows the brand name, logo and color of the agency, and the client name', async () => {
    const header = await portalHeader(
      account({
        brandName: 'Acme Agency',
        brandLogo: 'https://x.test/l.png',
        brandColor: '#112233',
      }),
      async () => 'Client One',
    );
    expect(header).toEqual({
      agency: { label: 'Acme Agency', logo: 'https://x.test/l.png', accent: '#112233' },
      clientName: 'Client One',
    });
  });

  it('shows no agency name and no logo when there is no brand', async () => {
    const header = await portalHeader(account({ brandName: null }), async () => 'Client One');
    expect(header.agency.label).toBe('');
    expect(header.agency.logo).toBeNull();
    expect(JSON.stringify(header)).not.toContain('Agency Person');
  });

  it('shows the logo and no name when there is a logo and no brand name', async () => {
    const header = await portalHeader(
      account({ brandName: '  ', brandLogo: 'https://x.test/l.png' }),
      async () => 'Client One',
    );
    expect(header.agency.label).toBe('');
    expect(header.agency.logo).toBe('https://x.test/l.png');
    expect(JSON.stringify(header)).not.toContain('Agency Person');
  });
});
