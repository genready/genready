import { ownerAccount } from '../../ee/account';

/**
 * For auth mocks in route tests: sign the request in as `user`, the owner of
 * their own account, the way the real middlewares do for a user without a team.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the mocks pass req of many shapes
export function withOwnerAccount(req: any, user: Partial<Express.User> & { id: string }): void {
  req.user = user;
  req.account = ownerAccount(user as Express.User);
}

/**
 * A `db` for tests that run the real auth middlewares: the account_members
 * read finds no row, so every user is the owner of their own account.
 *   vi.mock('../db', async () => ({ db: (await import('./helpers/fakeAccount')).noMembershipDb }));
 */
export const noMembershipDb = {
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
};
