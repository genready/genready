import { sendTransactionalEmail } from '../auth';
import { RULES } from '@shared/findings/rules';
import { publicAppUrl } from '../utils/publicAppUrl';
import { helpAddress } from '../utils/ownAddress';
import { safe } from './emailNotifications';
import { unsubscribeUrl } from './emailLinkToken';

export interface RegressionItem {
  ruleId: string;
  severity: string;
}

export interface RegressionEmailInput {
  userId: string;
  host: string;
  target: string;
  scannedAt: Date;
  items: RegressionItem[];
  link: { kind: 'report'; reportId: string } | { kind: 'domain'; domainId: string };
}

const MAX_LISTED = 10;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `12 Dec 2026`, in UTC. */
function formatDate(d: Date): string {
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * One line per rule and severity: a rule that came back on 3 pages of a site
 * is one problem to fix, not three lines that read the same.
 */
function describeGroups(items: RegressionItem[]): string[] {
  const counts = new Map<string, { item: RegressionItem; count: number }>();
  for (const item of items) {
    const key = `${item.ruleId}\u0000${item.severity}`;
    const group = counts.get(key);
    counts.set(key, { item, count: (group?.count ?? 0) + 1 });
  }

  return Array.from(counts.values()).map(({ item, count }) => {
    const rule = RULES[item.ruleId] as (typeof RULES)[string] | undefined;
    const line = `${rule?.metric ?? item.ruleId} (${item.severity})`;
    return count > 1 ? `${line} on ${count} pages` : line;
  });
}

export function buildRegressionEmail(input: RegressionEmailInput): {
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
} {
  const { userId, host, target, scannedAt, items, link } = input;
  const n = items.length;
  const base = publicAppUrl();
  const unsubscribe = unsubscribeUrl(userId);
  const helpUrl = `${helpAddress(base)}/help/regression-email-alerts`;

  const subject =
    n === 1 ? `A fix on ${host} stopped working` : `${n} fixes on ${host} stopped working`;
  const heading = n === 1 ? 'A fix stopped working' : `${n} fixes stopped working`;
  const intro = `GenReady scanned ${target} on ${formatDate(scannedAt)}. ${
    n === 1 ? '1 problem that had gone away is back.' : `${n} problems that had gone away are back.`
  }`;

  const lines = describeGroups(items);
  const listed = lines.slice(0, MAX_LISTED);
  const more = lines.length > MAX_LISTED ? `and ${lines.length - MAX_LISTED} more` : '';

  const [buttonLabel, buttonUrl] =
    link.kind === 'report'
      ? ['Open the report', `${base}/report/${encodeURIComponent(link.reportId)}`]
      : [
          'Open the site dashboard',
          `${base}/dashboard/domains/${encodeURIComponent(link.domainId)}`,
        ];

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 560px; margin: 0 auto; color: #111827;">
      <h2 style="margin-bottom: 8px;">${safe(heading)}</h2>
      <p style="margin: 0 0 16px 0;">${safe(intro)}</p>
      <ul style="margin: 0 0 16px 0; padding-left: 20px;">
        ${listed.map((line) => `<li style="margin-bottom: 4px;">${safe(line)}</li>`).join('\n        ')}
      </ul>
      ${more ? `<p style="margin: 0 0 16px 0;">${safe(more)}</p>` : ''}
      <p style="margin: 0 0 24px 0;">
        <a href="${safe(buttonUrl)}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">${safe(buttonLabel)}</a>
      </p>
      <p style="margin: 0; font-size: 12px; color: #6b7280;">You get this email because regression alerts are on for your GenReady account. Turn them off: <a href="${safe(unsubscribe)}">Unsubscribe</a>. How alerts work: <a href="${safe(helpUrl)}">Help</a>.</p>
    </div>
  `;

  const text = [
    heading,
    '',
    intro,
    '',
    ...listed.map((line) => `- ${line}`),
    ...(more ? [more] : []),
    '',
    `${buttonLabel}: ${buttonUrl}`,
    '',
    'You get this email because regression alerts are on for your GenReady account.',
    `Turn them off: Unsubscribe ${unsubscribe}`,
    `How alerts work: Help ${helpUrl}`,
  ].join('\n');

  const headers = {
    'List-Unsubscribe': `<${unsubscribe}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };

  return { subject, html, text, headers };
}

/** Never rejects: a failed alert must not break the scan that triggered it. */
export async function sendRegressionEmail(to: string, input: RegressionEmailInput): Promise<void> {
  try {
    await sendTransactionalEmail({ to, ...buildRegressionEmail(input) });
  } catch (err) {
    console.warn('[email] sendRegressionEmail failed', (err as Error)?.message);
  }
}
