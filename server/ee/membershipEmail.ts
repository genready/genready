import { INVITE_DAYS, type MemberRole } from '@shared/ee/agency';
import { escapeHtml } from '../utils/sanitization';
import { sendTransactionalEmail } from '../auth';

export type MembershipEmailKind = 'invite' | 'removed' | 'suspended' | 'owner_deleted';

export interface MembershipEmailContext {
  agencyName: string;
  role: MemberRole;
  /** The name of the client, for a client login. */
  clientName?: string | null;
  /** The accept link of an invite. */
  inviteUrl?: string;
  /** For owner_deleted: the account of this person was deleted too. Else it stays as a free account. */
  accountDeleted?: boolean;
}

interface Copy {
  subject: string;
  title: string;
  paragraphs: string[];
}

/** What the person sees: a team seat or a login for one client. */
function copyFor(kind: MembershipEmailKind, ctx: MembershipEmailContext): Copy {
  const agency = ctx.agencyName;
  const client = ctx.clientName?.trim() || 'your company';
  const isClient = ctx.role === 'client';

  switch (kind) {
    case 'invite':
      return {
        subject: `${agency} invited you to GenReady`,
        title: isClient ? `${agency} shared reports with you` : `${agency} invited you to its team`,
        paragraphs: isClient
          ? [
              `${agency} invited you to GenReady to see the AI readiness reports for ${client}. You can read the results and download the reports. You cannot change anything.`,
            ]
          : [
              `${agency} invited you to join its team on GenReady. A team member can work on all sites of ${agency}: run scans, read results and download reports. Billing, seats and deleting the account stay with the owner.`,
            ],
      };
    case 'removed':
      return {
        subject: `Your access to ${agency} on GenReady ended`,
        title: `${agency} ended your access`,
        paragraphs: [
          isClient
            ? `${agency} removed your login for the ${client} reports. You are signed out.`
            : `${agency} removed you from its team. You are signed out, and the API keys you made for its sites stopped working.`,
          'Your own GenReady account stays and is free.',
        ],
      };
    case 'suspended':
      return {
        subject: `Your access to ${agency} on GenReady is paused`,
        title: `${agency} paused your access`,
        paragraphs: [
          isClient
            ? `The plan of ${agency} changed, so your login for the ${client} reports is paused.`
            : `The plan of ${agency} has fewer seats now, so your seat in its team is paused.`,
          `It comes back when ${agency} has room again. Ask ${agency} if you need it sooner.`,
        ],
      };
    case 'owner_deleted':
      return {
        subject: `${agency} deleted its GenReady account`,
        title: `${agency} closed its account`,
        paragraphs: [
          isClient
            ? `${agency} deleted its GenReady account, so your login for the ${client} reports ended. ${
                ctx.accountDeleted
                  ? 'We deleted the login and the email address stored with it.'
                  : 'Your own GenReady account stays and is free.'
              }`
            : `${agency} deleted its GenReady account, so your access to its sites ended. Your own GenReady account stays and is free.`,
          'You do not need to do anything.',
        ],
      };
  }
}

/**
 * The email for a change in a team or client login. Pure. Every value is
 * escaped in the HTML. Each mail names the agency and says that GenReady sends it.
 */
export function buildMembershipEmail(
  kind: MembershipEmailKind,
  ctx: MembershipEmailContext,
): { subject: string; html: string; text: string } {
  const copy = copyFor(kind, ctx);
  const sentBy = `GenReady sends this email for ${ctx.agencyName}.`;
  const inviteLines =
    kind === 'invite' && ctx.inviteUrl
      ? [
          `The link works for ${INVITE_DAYS} days. If you did not expect this invite, ignore this email.`,
        ]
      : [];

  const htmlParagraphs = [...copy.paragraphs, ...inviteLines]
    .map((p) => `<p style="margin-top: 0;">${escapeHtml(p)}</p>`)
    .join('\n');
  const button =
    kind === 'invite' && ctx.inviteUrl
      ? `<p><a href="${escapeHtml(ctx.inviteUrl)}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">Accept the invite</a></p>
        <p style="font-size: 12px; color: #6b7280;">${escapeHtml(ctx.inviteUrl)}</p>`
      : '';
  const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 12px;">${escapeHtml(copy.title)}</h2>
        ${htmlParagraphs}
        ${button}
        <p style="font-size: 14px; color: #4b5563;">${escapeHtml(sentBy)}</p>
      </div>
    `;

  const textParts = [copy.title, '', ...copy.paragraphs];
  if (kind === 'invite' && ctx.inviteUrl) {
    textParts.push('', `Accept the invite: ${ctx.inviteUrl}`, '', ...inviteLines);
  }
  textParts.push('', sentBy);
  return { subject: copy.subject, html, text: textParts.join('\n') };
}

/**
 * Send the email. Returns false when sending fails. The log line has the kind
 * only: no address, no link, no error text (the text can hold the address).
 */
export async function sendMembershipEmail(
  kind: MembershipEmailKind,
  to: string,
  ctx: MembershipEmailContext,
): Promise<boolean> {
  try {
    await sendTransactionalEmail({ to, ...buildMembershipEmail(kind, ctx) });
    return true;
  } catch {
    console.error(`[membership-email] ${kind} email failed`);
    return false;
  }
}

/** What the owner reads when a plan change cancelled open member invites. */
export interface InvitesCancelledContext {
  /** The plan is an Agency plan. Else it has no team seats. */
  agency: boolean;
  /** The seats of the plan now, the owner included. */
  seats: number;
  /** The invited addresses whose invites ended. */
  emails: readonly string[];
  /** The Team page. */
  teamUrl: string;
}

/**
 * The email to the owner after a plan change cancelled open member invites.
 * Pure. The owner sees the full addresses: they are the owner's own invites.
 */
export function buildInvitesCancelledEmail(ctx: InvitesCancelledContext): {
  subject: string;
  html: string;
  text: string;
} {
  const title = 'Open invites were cancelled';
  const seats = `${ctx.seats} ${ctx.seats === 1 ? 'seat' : 'seats'}`;
  const lead = ctx.agency
    ? `Your plan now has ${seats}, so these open invites were cancelled:`
    : 'Your plan has no team seats now, so these open invites were cancelled:';
  const again = ctx.agency
    ? 'You can invite them again when a seat is free, from the Team page:'
    : 'You can invite them again from the Team page after you move back to an Agency plan:';
  const footer = 'GenReady sends this email to the owner of the account.';

  const items = ctx.emails.map((e) => `<li>${escapeHtml(e)}</li>`).join('');
  const html = `
      <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
        <h2 style="margin-bottom: 12px;">${escapeHtml(title)}</h2>
        <p style="margin-top: 0;">${escapeHtml(lead)}</p>
        <ul>${items}</ul>
        <p style="margin-top: 0;">${escapeHtml(again)}</p>
        <p><a href="${escapeHtml(ctx.teamUrl)}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">Open the Team page</a></p>
        <p style="font-size: 12px; color: #6b7280;">${escapeHtml(ctx.teamUrl)}</p>
        <p style="font-size: 14px; color: #4b5563;">${escapeHtml(footer)}</p>
      </div>
    `;
  const text = [
    title,
    '',
    lead,
    '',
    ...ctx.emails.map((e) => `- ${e}`),
    '',
    again,
    ctx.teamUrl,
    '',
    footer,
  ].join('\n');
  return { subject: 'Open invites were cancelled after your plan change', html, text };
}

/** Send the owner email. Returns false when sending fails. The log line has the kind only. */
export async function sendInvitesCancelledEmail(
  to: string,
  ctx: InvitesCancelledContext,
): Promise<boolean> {
  try {
    await sendTransactionalEmail({ to, ...buildInvitesCancelledEmail(ctx) });
    return true;
  } catch {
    console.error('[membership-email] invites_cancelled email failed');
    return false;
  }
}
