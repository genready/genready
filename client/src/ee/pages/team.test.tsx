// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountView } from '@shared/ee/agency';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '@/components/search-console/test-utils';
import { csrf, field, sentBodies, setValue } from '@/components/ai-visibility/test-fixtures';

const state = vi.hoisted(() => ({ account: null as AccountView | null }));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, account: state.account, isLoading: false }),
}));
const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { TeamContent } = await import('./team');

const TEAM = '/api/ee/team';
const view = (over: Partial<AccountView> = {}): AccountView => ({
  role: 'owner',
  plan: 'agency10',
  off: false,
  agencyName: 'Acme',
  clientId: null,
  clientName: null,
  ...over,
});

const member = (n: number, suspended = false) => ({
  userId: `00000000-0000-4000-8000-00000000000${n}`,
  name: `Member ${n}`,
  email: `member${n}@example.com`,
  suspended,
  createdAt: '2026-12-01T10:00:00.000Z',
});
const invite = (n: number, expired = false) => ({
  id: `11111111-1111-4111-8111-11111111111${n}`,
  email: `invitee${n}@example.com`,
  expiresAt: '2026-12-29T10:00:00.000Z',
  expired,
});
const team = (over: Record<string, unknown> = {}): Reply => ({
  body: {
    seats: 3,
    used: 1,
    owner: { name: 'Olga Owner', email: 'olga@acme.test' },
    members: [],
    invites: [],
    canManage: true,
    ...over,
  },
});
const done: Reply = { body: {} };

async function show(routes: Record<string, Reply>, account: AccountView = view()) {
  state.account = account;
  const mock = stubFetch({ ...csrf, ...routes });
  await render(<TeamContent />);
  return mock;
}
const callsTo = (mock: ReturnType<typeof stubFetch>, method: string, path: string) =>
  mock.mock.calls.filter(([u, init]) => String(u) === path && init?.method === method);

afterEach(() => {
  cleanup();
  toast.mockClear();
});

describe('Team page, owner', () => {
  it('shows the seat count and an invite form that works with a seat free', async () => {
    await show({ [TEAM]: team({ used: 1 }) });
    expect(pageText()).toContain('1 of 3 seats in use');
    expect(pageText()).toContain('Olga Owner');
    expect(field('Email address').disabled).toBe(false);
    expect(buttonByName('Send invite')).toBeDefined();
    expect(pageText()).not.toContain('All seats are in use.');
  });

  it('disables the invite form at 3 of 3', async () => {
    await show({ [TEAM]: team({ used: 3, members: [member(1)], invites: [invite(1)] }) });
    expect(pageText()).toContain('3 of 3 seats in use');
    expect(pageText()).toContain('All seats are in use.');
    expect(field('Email address').disabled).toBe(true);
    expect(buttonByName('Send invite')?.disabled).toBe(true);
  });

  it('sends an invite and clears the field', async () => {
    const mock = await show({
      [TEAM]: team(),
      [`${TEAM}/invites`]: { status: 201, body: { inviteId: 'i1', emailSent: true } },
    });
    await setValue(field('Email address'), 'New.Person@Example.com');
    await click(buttonByName('Send invite'));
    expect(sentBodies(mock, `${TEAM}/invites`)).toEqual([{ email: 'New.Person@Example.com' }]);
    expect(field('Email address').value).toBe('');
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Invite sent' }));
  });

  it('says so when the invite is saved but the email did not send', async () => {
    await show({
      [TEAM]: team(),
      [`${TEAM}/invites`]: { status: 201, body: { inviteId: 'i1', emailSent: false } },
    });
    await setValue(field('Email address'), 'a@example.com');
    await click(buttonByName('Send invite'));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Invite saved, email not sent' }),
    );
  });

  it('shows the server message when the invite is refused', async () => {
    await show({
      [TEAM]: team(),
      [`${TEAM}/invites`]: {
        status: 409,
        body: {
          code: 'NO_FREE_SEAT',
          message: 'All seats of this plan are in use. Remove a member or an open invite first.',
        },
      },
    });
    await setValue(field('Email address'), 'a@example.com');
    await click(buttonByName('Send invite'));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'All seats of this plan are in use.',
    );
  });

  it('resends and cancels an open invite, and marks an expired one', async () => {
    const i1 = invite(1);
    const i2 = invite(2, true);
    const mock = await show({
      [TEAM]: team({ used: 2, invites: [i1, i2] }),
      [`${TEAM}/invites/${i1.id}/resend`]: { body: { emailSent: true } },
      [`${TEAM}/invites/${i1.id}`]: done,
    });
    expect(pageText()).toContain('invitee1@example.com');
    expect(pageText()).toContain('Expired');
    await click(buttonByName(`Resend invite to ${i1.email}`));
    expect(callsTo(mock, 'POST', `${TEAM}/invites/${i1.id}/resend`)).toHaveLength(1);
    await click(buttonByName(`Cancel invite to ${i1.email}`));
    expect(callsTo(mock, 'DELETE', `${TEAM}/invites/${i1.id}`)).toHaveLength(1);
  });

  it('removes a member only after a confirm', async () => {
    const m = member(1);
    const mock = await show({
      [TEAM]: team({ used: 2, members: [m] }),
      [`${TEAM}/members/${m.userId}`]: done,
    });
    await click(buttonByName(`Remove ${m.name}`));
    expect(callsTo(mock, 'DELETE', `${TEAM}/members/${m.userId}`)).toHaveLength(0);
    expect(pageText()).toContain('Remove Member 1 from the team?');
    await click(buttonByName('Remove member'));
    expect(callsTo(mock, 'DELETE', `${TEAM}/members/${m.userId}`)).toHaveLength(1);
  });

  it('lets the owner choose who keeps a seat when members are paused', async () => {
    const [a, b, c] = [member(1), member(2, true), member(3, true)];
    const mock = await show({
      [TEAM]: team({ seats: 3, used: 2, members: [a, b, c] }),
      [`${TEAM}/active`]: team({ used: 3, members: [a, b, c] }),
    });
    expect(pageText()).toContain('2 members are paused');
    await click(buttonByName('Choose who keeps a seat'));
    expect(pageText()).toContain('Choose who keeps a seat');
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')];
    expect(boxes().map((x) => x.checked)).toEqual([true, false, false]);
    expect(pageText()).toContain('1 of 2 selected');
    await click(boxes()[1]);
    expect(boxes().map((x) => x.checked)).toEqual([true, true, false]);
    // The limit is seats - 1: the third box cannot be ticked.
    expect(boxes()[2].disabled).toBe(true);
    await click(buttonByName('Save'));
    expect(sentBodies(mock, `${TEAM}/active`)).toEqual([{ userIds: [a.userId, b.userId] }]);
  });

  describe('choose who keeps a seat, with paused members', () => {
    const [a, b, c] = [member(1), member(2, true), member(3, true)];
    const open = async () => {
      const mock = await show({
        [TEAM]: team({ seats: 3, used: 2, members: [a, b, c] }),
        [`${TEAM}/active`]: team({ used: 3, members: [a, b, c] }),
      });
      await click(buttonByName('Choose who keeps a seat'));
      return mock;
    };
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')];

    it('enables Save only when every free seat is picked', async () => {
      await open();
      // 2 free seats, 1 picked: the save would bring a paused member back at once.
      expect(buttonByName('Save')?.disabled).toBe(true);
      await click(boxes()[1]);
      expect(buttonByName('Save')?.disabled).toBe(false);
      await click(boxes()[0]);
      expect(buttonByName('Save')?.disabled).toBe(true);
    });

    it('tells the owner how many to pick and who gets the free seats', async () => {
      await open();
      expect(pageText()).toContain('Pick 2 people. Free seats go to paused members, oldest first.');
    });

    it('asks for as many people as there are members when the seats outnumber them', async () => {
      await show({
        [TEAM]: team({ seats: 5, used: 2, members: [a, b] }),
      });
      await click(buttonByName('Choose who keeps a seat'));
      expect(pageText()).toContain('Pick 2 people.');
      expect(buttonByName('Save')?.disabled).toBe(true);
      await click(boxes()[1]);
      expect(buttonByName('Save')?.disabled).toBe(false);
    });

    it('lets a long email wrap instead of cutting it', async () => {
      const long = { ...b, email: `${'very-long-address-'.repeat(6)}@example.com` };
      await show({ [TEAM]: team({ seats: 3, used: 2, members: [a, long] }) });
      await click(buttonByName('Choose who keeps a seat'));
      const dialog = document.querySelector('[role="dialog"]')!;
      const cell = [...dialog.querySelectorAll('span')].find((x) => x.textContent === long.email)!;
      expect(cell.className).not.toContain('truncate');
      expect(cell.className).toContain('break-words');
      expect(dialog.querySelector('.truncate')).toBeNull();
    });
  });

  it('shows no pick button when no member is paused', async () => {
    await show({ [TEAM]: team({ used: 2, members: [member(1)] }) });
    expect(buttonByName('Choose who keeps a seat')).toBeUndefined();
  });
});

describe('Team page, member', () => {
  it('shows the list and no controls', async () => {
    await show(
      { [TEAM]: team({ canManage: false, used: 2, members: [member(1)], invites: [invite(1)] }) },
      view({ role: 'member' }),
    );
    expect(pageText()).toContain('Member 1');
    expect(pageText()).toContain('Olga Owner');
    expect(buttonByName(/^Remove/)).toBeUndefined();
    expect(buttonByName(/^Resend/)).toBeUndefined();
    expect(buttonByName(/^Cancel/)).toBeUndefined();
    expect(buttonByName('Send invite')).toBeUndefined();
    expect(document.querySelector('input')).toBeNull();
  });
});

describe('Team page, plan that is not Agency', () => {
  it('shows the upgrade card and the paused members with Remove, and no invite form', async () => {
    const m = member(1, true);
    await show({ [TEAM]: team({ seats: 1, used: 1, members: [m] }) }, view({ plan: 'pro3' }));
    expect(pageText()).toContain('Teams are part of the Agency plans');
    expect(document.querySelector('a[href="/pricing"]')).not.toBeNull();
    expect(pageText()).toContain('Member 1');
    expect(buttonByName(`Remove ${m.name}`)).toBeDefined();
    expect(buttonByName('Send invite')).toBeUndefined();
    expect(buttonByName('Choose who keeps a seat')).toBeUndefined();
  });
});

describe('Team page, read failure', () => {
  it('shows the server message', async () => {
    await show({
      [TEAM]: {
        status: 403,
        body: { code: 'OWNER_ONLY', message: 'Only the account owner can do this.' },
      },
    });
    expect(pageText()).toContain('Only the account owner can do this.');
  });
});
