/**
 * The email with the result of the free snapshot. The job calls notifyFinished
 * after each step that can end a snapshot. A row is claimed first and the mail
 * goes out second, so nobody gets 2 mails. A crash between the two loses the
 * mail, and the result is still on the report.
 */
import { AI_ENGINES, MAX_TRACK_PROMPTS, SNAPSHOT_PROMPTS } from '../../../shared/aiTracking';
import { sendTransactionalEmail } from '../../auth';
import { pool } from '../../db';
import { publicAppUrl } from '../../utils/publicAppUrl';
import { pricingHint } from '../../utils/pricingHint';
import { safe } from '../emailNotifications';
import { errorLabel, hasTracking } from './queue';
import { getSnapshotView } from './snapshot';

interface SnapshotEmailInput {
  hostname: string;
  /** Null: the snapshot started from the page of the site, or the report is gone. */
  reportId: string | null;
  domainId: string;
  mentioned: number;
  answers: number;
}

export function buildSnapshotEmail(input: SnapshotEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const { hostname, reportId, domainId, mentioned, answers } = input;
  const base = publicAppUrl();
  // The app address, not the public one: a person who is signed out goes through
  // sign-in, because only the account of the snapshot sees its result. A report
  // without an owner opens from there at its public address.
  const resultUrl = reportId
    ? `${base}/dashboard/report/${encodeURIComponent(reportId)}`
    : `${base}/dashboard/domains/${encodeURIComponent(domainId)}/visibility`;
  const plansUrl = `${base}/pricing`;

  const isNamed = mentioned > 0;
  const subject = isNamed
    ? `${hostname}: your brand is in ${mentioned} of ${answers} AI answers`
    : `${hostname}: AI answers do not name your brand yet`;
  const heading = isNamed
    ? `Your brand appears in ${mentioned} of ${answers} AI answers`
    : `None of the ${answers} AI answers names your brand`;
  const intro = `We asked ${AI_ENGINES.length} AI engines ${SNAPSHOT_PROMPTS} questions about the topics of ${hostname}. The result shows the count for each engine and the questions we asked.`;
  const next = `This was one check. AI answers change from day to day, so a paid plan asks up to ${MAX_TRACK_PROMPTS} questions 3 times a week and shows which sites AI cites when it leaves you out.`;
  // Empty in a self-hosted copy, which has no plans.
  const plans = pricingHint(`${next}\nSee the plans:`, '').trim();
  const reason = `You get this email because your GenReady account has a free AI snapshot of ${hostname}.`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <h2 style="margin-bottom: 8px;">${safe(heading)}</h2>
      <p style="margin: 0 0 16px 0; color: #4b5563;">${safe(intro)}</p>
      <p style="margin: 0 0 24px 0;">
        <a href="${safe(resultUrl)}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">See the result</a>
      </p>
      ${plans && `<p style="margin: 0 0 16px 0; color: #4b5563;">${safe(next)} <a href="${safe(plansUrl)}">See the plans</a>.</p>`}
      <p style="font-size: 12px; color: #6b7280; margin-top: 24px;">${safe(reason)}</p>
    </div>
  `;
  const text = [
    heading,
    '',
    intro,
    '',
    `See the result: ${resultUrl}`,
    '',
    ...(plans ? [plans, ''] : []),
    reason,
  ].join('\n');
  return { subject, html, text };
}

interface FinishedRow {
  user_id: string;
  domain_id: string;
  hostname: string;
  report_id: string | null;
  email: string;
  plan: string | null;
  role: string;
  removed: boolean;
}

async function sendResult(row: FinishedRow): Promise<void> {
  const { mentioned, answers } = await getSnapshotView(row.user_id, row.domain_id);
  const mail = buildSnapshotEmail({
    hostname: row.hostname,
    reportId: row.report_id,
    domainId: row.domain_id,
    mentioned,
    answers,
  });
  await sendTransactionalEmail({ to: row.email, ...mail });
}

/**
 * One mail for each snapshot that ended with a result. A removed site and an
 * account that has the tracking by now get none, and their row counts as told.
 */
export async function notifyFinished(now: Date): Promise<void> {
  const { rows } = await pool.query<FinishedRow>(
    `UPDATE ai_snapshots s SET notified_at = $1
     FROM users u, domains d
     WHERE u.id = s.user_id AND d.id = s.domain_id
       AND s.status = 'done' AND s.notified_at IS NULL
     RETURNING s.user_id, s.domain_id, s.hostname, s.report_id, u.email, u.plan, u.role,
               d.archived_at IS NOT NULL AS removed`,
    [now],
  );
  for (const row of rows) {
    if (row.removed || hasTracking(row)) continue;
    try {
      await sendResult(row);
    } catch (err) {
      console.error(
        `[ai-tracking] the snapshot mail for domain ${row.domain_id} failed: ${errorLabel(err)}`,
      );
    }
  }
}
