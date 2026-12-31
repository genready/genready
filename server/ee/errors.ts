import { isSelfHosted } from '../selfHost/mode';
import { ownAddress } from '../utils/ownAddress';
import { AGENCY_CODES, SEAT_SUSPENDED_MESSAGE, type AgencyCode } from '@shared/ee/agency';

/** The answer of the API without an Agency plan. A self-hosted copy has no pricing page. */
export const agencyPlanText = (): string =>
  isSelfHosted()
    ? 'Teams and clients are part of GenReady Cloud. Contact support@genready.ai.'
    : `Teams and clients are part of the Agency plan. See ${ownAddress()}/pricing.`;

/** An agency rule refused the action. The route answers it with agencyErrorAnswer. */
export class AgencyError extends Error {
  readonly code: AgencyCode;

  constructor(code: AgencyCode) {
    super(code);
    this.name = 'AgencyError';
    this.code = code;
  }
}

/** The client of a request is not a client of the owner of the account. The route answers 404. */
export class ClientNotFoundError extends Error {
  constructor() {
    super('CLIENT_NOT_FOUND');
    this.name = 'ClientNotFoundError';
  }
}

/** The text of each code. The client shows these as they are. */
const MESSAGES: Record<AgencyCode, string> = {
  CLIENT_ACCOUNT: 'This login opens the client portal only.',
  SEAT_SUSPENDED: SEAT_SUSPENDED_MESSAGE,
  CLIENT_ACCESS_OFF: 'The client portal of this agency is off. Ask the agency to turn it on again.',
  OWNER_ONLY: 'Only the account owner can do this.',
  NO_FREE_SEAT: 'All seats of this plan are in use. Remove a member or an open invite first.',
  CLIENT_USER_LIMIT: 'This client has the most logins that it can have. Remove one first.',
  CLIENT_NAME_TAKEN: 'You already have a client with this name.',
  INVITE_NOT_FOUND: 'This invite does not exist, has expired, or was already used.',
  INVITE_EMAIL_MISMATCH:
    'This invite is for another email address. Sign in with the invited address.',
  INVITE_OFF: 'This agency does not have an Agency plan right now, so the invite is off.',
  ALREADY_IN_TEAM: 'This email already belongs to a team.',
  OWNS_A_TEAM: 'This account has a team or clients of its own. A user can be in one team only.',
  HAS_SITES:
    'This account has sites of its own. Delete them first, or invite a different email address.',
  HAS_PAID_PLAN:
    'This account has a paid plan or a subscription. Cancel it first, or invite a different email address.',
  TOO_MANY_ACTIVE: 'You picked more members than the plan has seats.',
  SITE_NOT_FOUND: 'This site was not found.',
  ALREADY_INVITED: 'This email already has an open invite. Cancel it first.',
};

const STATUS: Partial<Record<AgencyCode, number>> = {
  [AGENCY_CODES.INVITE_NOT_FOUND]: 404,
  [AGENCY_CODES.SITE_NOT_FOUND]: 404,
  [AGENCY_CODES.INVITE_EMAIL_MISMATCH]: 403,
  [AGENCY_CODES.OWNER_ONLY]: 403,
  [AGENCY_CODES.TOO_MANY_ACTIVE]: 400,
  [AGENCY_CODES.ALREADY_INVITED]: 409,
};

/** The HTTP answer for an AgencyError, or null for any other error. */
export function agencyErrorAnswer(
  err: unknown,
): { status: number; code: AgencyCode; message: string } | null {
  if (!(err instanceof AgencyError)) return null;
  return { status: STATUS[err.code] ?? 409, code: err.code, message: MESSAGES[err.code] };
}
