import { describe, it, expect, vi, beforeEach } from 'vitest';

const send = vi.fn();
vi.mock('../auth', () => ({ sendTransactionalEmail: (...a: unknown[]) => send(...a) }));

import { escapeHtml } from '../utils/sanitization';
import {
  buildMembershipEmail,
  sendMembershipEmail,
  type MembershipEmailKind,
} from './membershipEmail';

const URL_ = 'https://genready.ai/invite/tok_123';
const ctx = { agencyName: 'Acme Web', role: 'member' as const, inviteUrl: URL_ };
const KINDS: MembershipEmailKind[] = ['invite', 'removed', 'suspended', 'owner_deleted'];

beforeEach(() => {
  send.mockReset();
});

describe('buildMembershipEmail', () => {
  it('names the agency, the link and GenReady in the invite, and the 7 days', () => {
    const mail = buildMembershipEmail('invite', ctx);
    // escapeHtml writes "/" as an entity. A browser reads it back as the same link.
    expect(mail.html).toContain(escapeHtml(URL_));
    expect(mail.text).toContain(URL_);
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain('Acme Web');
      expect(part).toContain('GenReady');
      expect(part).toContain('7 days');
    }
    expect(mail.subject).toContain('Acme Web');
  });

  it('says what a team member can do and what a client can do', () => {
    const member = buildMembershipEmail('invite', ctx).text;
    expect(member).toMatch(/all (the )?sites/i);
    const client = buildMembershipEmail('invite', {
      ...ctx,
      role: 'client',
      clientName: 'Bluebird',
    }).text;
    expect(client).toContain('Bluebird');
    expect(client).toMatch(/reports/i);
  });

  it('names the agency and GenReady in every kind, with no em dash and no brief', () => {
    for (const kind of KINDS) {
      const mail = buildMembershipEmail(kind, ctx);
      for (const part of [mail.subject, mail.html, mail.text]) {
        expect(part).not.toContain('\u2014');
        expect(part.toLowerCase()).not.toContain('brief');
      }
      expect(mail.html).toContain('Acme Web');
      expect(mail.text).toContain('Acme Web');
      expect(mail.html).toContain('GenReady');
      expect(mail.text).toContain('GenReady');
    }
  });

  it('escapes the agency name, the client name and the link in the HTML', () => {
    const mail = buildMembershipEmail('invite', {
      agencyName: '<b>Evil</b>',
      role: 'client',
      clientName: '<i>C</i>',
      inviteUrl: 'https://genready.ai/invite/a"b',
    });
    expect(mail.html).not.toContain('<b>Evil</b>');
    expect(mail.html).toContain('&lt;b&gt;Evil');
    expect(mail.html).not.toContain('<i>C</i>');
    expect(mail.html).not.toContain('a"b');
  });
});

describe('owner_deleted for a client login', () => {
  const client = { ...ctx, role: 'client' as const, clientName: 'Bluebird' };

  it('says the login was deleted only when the account was deleted', () => {
    const gone = buildMembershipEmail('owner_deleted', { ...client, accountDeleted: true }).text;
    expect(gone).toContain('We deleted the login');
    expect(gone).not.toContain('stays and is free');
  });

  it('says the account stays when it was not deleted', () => {
    const kept = buildMembershipEmail('owner_deleted', client).text;
    expect(kept).toContain('stays and is free');
    expect(kept).not.toContain('We deleted');
  });
});

describe('sendMembershipEmail', () => {
  it('sends the mail to the address and returns true', async () => {
    send.mockResolvedValue(undefined);
    await expect(sendMembershipEmail('invite', 'ann@x.com', ctx)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'ann@x.com' }));
  });

  it('returns false on an error and logs the kind without the address or the link', async () => {
    send.mockRejectedValue(new Error('Resend down for ann@x.com'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(sendMembershipEmail('removed', 'ann@x.com', ctx)).resolves.toBe(false);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).toContain('removed');
    expect(logged).not.toContain('ann@x.com');
    expect(logged).not.toContain('tok_123');
    spy.mockRestore();
  });
});

describe('the owner email for open invites that a plan change cancelled', () => {
  const TEAM = 'https://genready.ai/settings/team';
  const emails = ['ann@example.com', 'bo<b>@example.com'];

  it('names the seats, lists each address and links the Team page', async () => {
    const { buildInvitesCancelledEmail } = await import('./membershipEmail');
    const mail = buildInvitesCancelledEmail({ agency: true, seats: 3, emails, teamUrl: TEAM });
    expect(mail.subject).toBe('Open invites were cancelled after your plan change');
    expect(mail.text).toBe(
      [
        'Open invites were cancelled',
        '',
        'Your plan now has 3 seats, so these open invites were cancelled:',
        '',
        '- ann@example.com',
        '- bo<b>@example.com',
        '',
        'You can invite them again when a seat is free, from the Team page:',
        TEAM,
        '',
        'GenReady sends this email to the owner of the account.',
      ].join('\n'),
    );
    expect(mail.html).toContain('<li>ann@example.com</li>');
    expect(mail.html).toContain(escapeHtml('bo<b>@example.com'));
    expect(mail.html).not.toContain('bo<b>');
    expect(mail.html).toContain(escapeHtml(TEAM));
  });

  it('says that the plan has no team seats when it is not an Agency plan', async () => {
    const { buildInvitesCancelledEmail } = await import('./membershipEmail');
    const mail = buildInvitesCancelledEmail({ agency: false, seats: 1, emails, teamUrl: TEAM });
    expect(mail.text).toContain(
      'Your plan has no team seats now, so these open invites were cancelled:',
    );
    expect(mail.text).toContain(
      'You can invite them again from the Team page after you move back to an Agency plan:',
    );
  });

  it('has no em dash in any part', async () => {
    const { buildInvitesCancelledEmail } = await import('./membershipEmail');
    for (const agency of [true, false]) {
      const mail = buildInvitesCancelledEmail({ agency, seats: 2, emails, teamUrl: TEAM });
      for (const part of [mail.subject, mail.html, mail.text]) {
        expect(part).not.toContain('\u2014');
      }
    }
  });

  it('logs the kind only when the send fails, never an address', async () => {
    const { sendInvitesCancelledEmail } = await import('./membershipEmail');
    send.mockRejectedValue(new Error('smtp down for owner@example.com'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const ok = await sendInvitesCancelledEmail('owner@example.com', {
        agency: true,
        seats: 3,
        emails,
        teamUrl: TEAM,
      });
      expect(ok).toBe(false);
      const lines = err.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(lines).toContain('[membership-email] invites_cancelled email failed');
      expect(lines).not.toContain('@example.com');
    } finally {
      err.mockRestore();
    }
  });
});
