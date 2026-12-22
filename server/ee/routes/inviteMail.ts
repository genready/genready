import type { Request } from 'express';
import type { MemberRole } from '@shared/ee/agency';
import { getAppBaseUrl } from '../../utils/appBaseUrl';
import { agencyName } from '../../utils/pdfBranding';
import { clientNameOf } from '../membership';
import { sendMembershipEmail } from '../membershipEmail';

/** The accept link of an invite. The token is in the path, so it stays out of logs that hold a query string. */
export function inviteUrl(req: Request, token: string): string {
  return `${getAppBaseUrl(req)}/invite/${token}`;
}

/** Email an invite link for the account of the request. False when the email fails. */
export async function sendInviteEmail(
  req: Request,
  invite: { token: string; email: string; role: MemberRole; clientId: string | null },
): Promise<boolean> {
  const clientName = invite.clientId ? await clientNameOf(invite.clientId) : null;
  return sendMembershipEmail('invite', invite.email, {
    agencyName: agencyName(req.account!.owner),
    role: invite.role,
    clientName,
    inviteUrl: inviteUrl(req, invite.token),
  });
}
