import { PLANS, type PlanName } from '../plans';

/** The role of a user in an account. The owner has no row in account_members. */
export type AccountRole = 'owner' | 'member' | 'client';
/** The role of a row in account_members or account_invites. */
export type MemberRole = 'member' | 'client';

/** Client logins that one client can have. */
export const CLIENT_USERS_PER_CLIENT = 5;
/** Days that an invite stays open. */
export const INVITE_DAYS = 7;
/** Days of data in the client report. */
export const CLIENT_REPORT_DAYS = 28;
/** Longest client name. */
export const CLIENT_NAME_MAX = 120;
/** Places that the client report lists. */
export const REPORT_TOP_PLACES = 5;

/** True for a plan of family agency or internal. False for an unknown key. */
export function isAgencyPlan(plan: string | null | undefined): boolean {
  if (!plan || !Object.prototype.hasOwnProperty.call(PLANS, plan)) return false;
  const family = PLANS[plan as PlanName].family;
  return family === 'agency' || family === 'internal';
}

/** The codes of the agency API errors. */
export const AGENCY_CODES = {
  CLIENT_ACCOUNT: 'CLIENT_ACCOUNT',
  SEAT_SUSPENDED: 'SEAT_SUSPENDED',
  CLIENT_ACCESS_OFF: 'CLIENT_ACCESS_OFF',
  OWNER_ONLY: 'OWNER_ONLY',
  NO_FREE_SEAT: 'NO_FREE_SEAT',
  CLIENT_USER_LIMIT: 'CLIENT_USER_LIMIT',
  CLIENT_NAME_TAKEN: 'CLIENT_NAME_TAKEN',
  INVITE_NOT_FOUND: 'INVITE_NOT_FOUND',
  INVITE_EMAIL_MISMATCH: 'INVITE_EMAIL_MISMATCH',
  INVITE_OFF: 'INVITE_OFF',
  ALREADY_IN_TEAM: 'ALREADY_IN_TEAM',
  OWNS_A_TEAM: 'OWNS_A_TEAM',
  HAS_SITES: 'HAS_SITES',
  HAS_PAID_PLAN: 'HAS_PAID_PLAN',
  TOO_MANY_ACTIVE: 'TOO_MANY_ACTIVE',
  SITE_NOT_FOUND: 'SITE_NOT_FOUND',
  ALREADY_INVITED: 'ALREADY_INVITED',
} as const;
export type AgencyCode = (typeof AGENCY_CODES)[keyof typeof AGENCY_CODES];

/** The text of the SEAT_SUSPENDED answer. The server sends it and the paused-seat page shows it. */
export const SEAT_SUSPENDED_MESSAGE =
  'Your seat in this team is paused. Ask the account owner for a seat.';

/** The `account` block of GET /api/auth/user. */
export interface AccountView {
  role: AccountRole;
  /** Null for a client user: the portal shows no plan. */
  plan: string | null;
  off: boolean;
  agencyName: string | null;
  clientId: string | null;
  clientName: string | null;
}
