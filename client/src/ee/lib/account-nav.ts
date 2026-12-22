import { isAgencyPlan, type AccountView } from '@shared/ee/agency';

type MaybeAccount = AccountView | null | undefined;

/** "Team" in the menus: every role but the client, on an Agency plan. */
export function showTeamLink(account: MaybeAccount): boolean {
  return !!account && account.role !== 'client' && isAgencyPlan(account.plan);
}

/** "Billing" belongs to the owner. A member has no billing of their own. */
export function showBillingLink(account: MaybeAccount): boolean {
  return account?.role !== 'member';
}
