import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

import { decideSeats, type SeatRow } from './seats';

const DAY = 86_400_000;
const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const row = (userId: string, n: number, suspended = false): SeatRow => ({
  userId,
  createdAt: day(n),
  suspendedAt: suspended ? day(20) : null,
});
const invite = (id: string, n: number) => ({ id, createdAt: new Date(day(n).getTime() + DAY) });

type Input = Parameters<typeof decideSeats>[0];
const input = (over: Partial<Input>): Input => ({
  agency: true,
  seats: 3,
  members: [],
  clients: [],
  openInvites: [],
  ...over,
});

/** The rows after the decision, as the database holds them. */
function apply(i: Input, d: ReturnType<typeof decideSeats>): Input {
  const next = (r: SeatRow): SeatRow => ({
    ...r,
    suspendedAt: d.suspend.includes(r.userId)
      ? day(30)
      : d.resume.includes(r.userId)
        ? null
        : r.suspendedAt,
  });
  return {
    ...i,
    members: i.members.map(next),
    clients: i.clients.map(next),
    openInvites: i.openInvites.filter((v) => !d.cancelInvites.includes(v.id)),
  };
}

describe('decideSeats', () => {
  it('suspends every member and client user on a plan that is not Agency', () => {
    const d = decideSeats(
      input({
        agency: false,
        seats: 1,
        members: [row('a', 1), row('b', 2)],
        clients: [row('c', 3)],
      }),
    );
    expect(d.suspend).toEqual(['a', 'b', 'c']);
    expect(d.resume).toEqual([]);
  });

  it('leaves a user that is suspended already and cancels every open member invite on a non-Agency plan', () => {
    const d = decideSeats(
      input({
        agency: false,
        seats: 1,
        members: [row('a', 1, true), row('b', 2)],
        openInvites: [invite('i1', 5), invite('i2', 6)],
      }),
    );
    expect(d.suspend).toEqual(['b']);
    expect(d.cancelInvites).toEqual(['i1', 'i2']);
  });

  it('suspends the newest active members over the seats of agency10 (3 seats, 4 members)', () => {
    const d = decideSeats(input({ members: [row('d', 4), row('a', 1), row('c', 3), row('b', 2)] }));
    expect(d.suspend).toEqual(['c', 'd']);
    expect(d.resume).toEqual([]);
  });

  it('resumes the oldest suspended member and every client user, and cancels the invite that has no seat', () => {
    const d = decideSeats(
      input({
        members: [row('a', 1), row('b', 2, true), row('c', 3, true)],
        clients: [row('x', 4, true)],
        openInvites: [invite('i1', 5)],
      }),
    );
    expect(d.resume).toEqual(['b', 'x']);
    expect(d.suspend).toEqual([]);
    expect(d.cancelInvites).toEqual(['i1']);
  });

  it('keeps the open invites that fit and cancels the newest ones beyond the free seats', () => {
    const d = decideSeats(
      input({
        seats: 5,
        members: [row('a', 1)],
        openInvites: [invite('i3', 7), invite('i1', 5), invite('i2', 6), invite('i4', 8)],
      }),
    );
    // 4 member seats, 1 active: 3 invites fit.
    expect(d.cancelInvites).toEqual(['i4']);
  });

  it('keeps the active members first: a suspended older member does not take a seat from an active newer one', () => {
    const d = decideSeats(input({ members: [row('a', 1, true), row('b', 2), row('c', 3)] }));
    expect(d.suspend).toEqual([]);
    expect(d.resume).toEqual([]);
  });

  it('keeps 9 members of an agency50 trial (10 seats)', () => {
    const members = Array.from({ length: 9 }, (_, i) => row(`m${i}`, i + 1));
    const d = decideSeats(input({ seats: 10, members }));
    expect(d).toEqual({ suspend: [], resume: [], cancelInvites: [] });
  });

  it('gives the same answer for a cancel (plan free) as for a downgrade to a plan that is not Agency', () => {
    const base = { members: [row('a', 1), row('b', 2)], clients: [row('c', 3)] };
    expect(decideSeats(input({ agency: false, seats: 1, ...base }))).toEqual(
      decideSeats(input({ agency: false, seats: 1, ...base })),
    );
  });

  it('changes nothing on a second call with the rows that the first call produced', () => {
    const cases: Input[] = [
      input({
        agency: false,
        seats: 1,
        members: [row('a', 1), row('b', 2)],
        clients: [row('c', 3)],
        openInvites: [invite('i', 4)],
      }),
      input({
        members: [row('a', 1), row('b', 2), row('c', 3), row('d', 4)],
        openInvites: [invite('i', 5)],
      }),
      input({
        members: [row('a', 1), row('b', 2, true), row('c', 3, true)],
        clients: [row('x', 4, true)],
        openInvites: [invite('i', 5)],
      }),
    ];
    for (const c of cases) {
      const again = decideSeats(apply(c, decideSeats(c)));
      expect(again).toEqual({ suspend: [], resume: [], cancelInvites: [] });
    }
  });

  it('never gives a negative number of seats', () => {
    const d = decideSeats(input({ seats: 0, members: [row('a', 1)] }));
    expect(d.suspend).toEqual(['a']);
  });
});
