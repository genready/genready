import { sendTransactionalEmail } from '../auth';
import { publicAppUrl } from '../utils/publicAppUrl';
import { ownAddress } from '../utils/ownAddress';
import { NO_PAGE_SCANNED_MESSAGE, unscannedPagesText } from '@shared/scanResult';

/** Escape a value for an HTML email body. */
export function safe(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

function formatScore(score: number | undefined): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return '—';
  return String(Math.round(score));
}

export interface SiteAnalysisCompletedPayload {
  to: string;
  hostname: string;
  overall: number | undefined;
  content: number | undefined;
  crawlability: number | undefined;
  domainId: string;
  siteAnalysisId: string;
  /** Pages of the run without a result. The score does not count them. */
  failedPages?: number;
}

export async function sendSiteAnalysisCompletedEmail(
  payload: SiteAnalysisCompletedPayload,
): Promise<void> {
  const { to, hostname } = payload;
  const dashboardUrl = `${publicAppUrl()}/dashboard/domains/${payload.domainId}`;
  const overall = formatScore(payload.overall);
  const content = formatScore(payload.content);
  const crawlability = formatScore(payload.crawlability);
  const unscanned = unscannedPagesText(payload.failedPages);

  const subject = `Your ${hostname} site analysis is ready — overall ${overall}`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <h2 style="margin-bottom: 8px;">Site analysis complete</h2>
      <p style="margin: 0 0 16px 0; color: #4b5563;">
        GenReady has finished analyzing <strong>${hostname}</strong>.
      </p>

      <table role="presentation" style="border-collapse: collapse; margin-bottom: 20px;">
        <tr>
          <td style="padding: 8px 16px; border: 1px solid #e5e7eb; background: #f9fafb;">
            <div style="font-size: 11px; text-transform: uppercase; color: #6b7280;">Overall</div>
            <div style="font-size: 24px; font-weight: 700; color: #111827;">${overall}</div>
          </td>
          <td style="padding: 8px 16px; border: 1px solid #e5e7eb; background: #f9fafb;">
            <div style="font-size: 11px; text-transform: uppercase; color: #6b7280;">Content</div>
            <div style="font-size: 24px; font-weight: 700; color: #111827;">${content}</div>
          </td>
          <td style="padding: 8px 16px; border: 1px solid #e5e7eb; background: #f9fafb;">
            <div style="font-size: 11px; text-transform: uppercase; color: #6b7280;">Crawlability</div>
            <div style="font-size: 24px; font-weight: 700; color: #111827;">${crawlability}</div>
          </td>
        </tr>
      </table>
${unscanned ? `\n      <p style="margin: 0 0 16px 0; color: #4b5563;">${unscanned}</p>\n` : ''}
      <p style="margin: 0 0 16px 0;">
        <a href="${dashboardUrl}"
           style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">
          View full report
        </a>
      </p>

      <p style="font-size: 12px; color: #6b7280; margin-top: 24px;">
        You're receiving this email because you ran a site analysis on GenReady.
      </p>
    </div>
  `;

  const text = [
    `Site analysis complete for ${hostname}`,
    ``,
    `Overall:      ${overall}`,
    `Content:      ${content}`,
    `Crawlability: ${crawlability}`,
    ``,
    ...(unscanned ? [unscanned, ``] : []),
    `View the full report: ${dashboardUrl}`,
  ].join('\n');

  try {
    await sendTransactionalEmail({ to, subject, html, text });
  } catch (err) {
    // The email service swallows misconfiguration by default; other errors
    // bubble up so the caller can log them.
    console.warn('[email] sendSiteAnalysisCompletedEmail failed', (err as Error)?.message);
  }
}

export interface SiteNotScannedPayload {
  to: string;
  hostname: string;
  domainId: string;
}

/** Instead of the completion email, when no page of the run gave a result. */
export async function sendSiteNotScannedEmail(payload: SiteNotScannedPayload): Promise<void> {
  const { to, hostname } = payload;
  const dashboardUrl = `${publicAppUrl()}/dashboard/domains/${payload.domainId}`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <h2 style="margin-bottom: 8px;">We could not scan ${safe(hostname)}</h2>
      <p style="margin: 0 0 16px 0; color: #4b5563;">${NO_PAGE_SCANNED_MESSAGE}</p>
      <p style="margin: 0 0 16px 0;">
        <a href="${dashboardUrl}"
           style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">
          Open the site
        </a>
      </p>

      <p style="font-size: 12px; color: #6b7280; margin-top: 24px;">
        You're receiving this email because you ran a site analysis on GenReady.
      </p>
    </div>
  `;
  const text = [NO_PAGE_SCANNED_MESSAGE, ``, `Open the site: ${dashboardUrl}`].join('\n');

  try {
    await sendTransactionalEmail({ to, subject: `We could not scan ${hostname}`, html, text });
  } catch (err) {
    console.warn('[email] sendSiteNotScannedEmail failed', (err as Error)?.message);
  }
}

export interface ScheduledScanCompletedPayload {
  to: string;
  url: string;
  overall: number | undefined;
  reportId: string;
  scheduledScanId: string;
}

export async function sendScheduledScanCompletedEmail(
  payload: ScheduledScanCompletedPayload,
): Promise<void> {
  const { to, url } = payload;
  const reportUrl = `${publicAppUrl()}/report/${payload.reportId}`;
  const manageUrl = `${publicAppUrl()}/scheduled-scans`;
  const overall = formatScore(payload.overall);

  const displayUrl = url.length > 60 ? url.slice(0, 57) + '...' : url;
  const subject = `Scheduled scan complete — ${displayUrl} scored ${overall}`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <h2 style="margin-bottom: 8px;">Scheduled scan complete</h2>
      <p style="margin: 0 0 16px 0; color: #4b5563;">
        GenReady has finished your scheduled scan of <strong>${safe(url)}</strong>.
      </p>

      <table role="presentation" style="border-collapse: collapse; margin-bottom: 20px;">
        <tr>
          <td style="padding: 8px 16px; border: 1px solid #e5e7eb; background: #f9fafb;">
            <div style="font-size: 11px; text-transform: uppercase; color: #6b7280;">Overall</div>
            <div style="font-size: 24px; font-weight: 700; color: #111827;">${overall}</div>
          </td>
        </tr>
      </table>

      <p style="margin: 0 0 8px 0;">
        <a href="${reportUrl}"
           style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">
          View full report
        </a>
      </p>

      <p style="margin: 16px 0 0 0; font-size: 13px; color: #6b7280;">
        <a href="${manageUrl}" style="color: #6b7280;">Manage scheduled scans</a>
      </p>
    </div>
  `;

  const text = [
    `Scheduled scan complete`,
    ``,
    `URL:     ${url}`,
    `Overall: ${overall}`,
    ``,
    `View report: ${reportUrl}`,
    `Manage: ${manageUrl}`,
  ].join('\n');

  try {
    await sendTransactionalEmail({ to, subject, html, text });
  } catch (err) {
    console.warn('[email] sendScheduledScanCompletedEmail failed', (err as Error)?.message);
  }
}

export interface VerificationLostPayload {
  to: string;
  hostname: string;
  /** What the recheck found, from runVerification. */
  detail: string;
  domainId: string;
}

/**
 * A verified domain failed its weekly recheck. Without this the domain
 * silently became unverified: its page scans stopped joining its history and
 * another account could claim it, and the owner was never told.
 */
export async function sendVerificationLostEmail(payload: VerificationLostPayload): Promise<void> {
  const { to, hostname, detail } = payload;
  const siteUrl = `${publicAppUrl()}/dashboard/domains/${payload.domainId}`;
  const subject = `We could not confirm you own ${hostname}`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <h2 style="margin-bottom: 8px;">${safe(hostname)} is no longer verified</h2>
      <p style="margin: 0 0 12px 0;">We check every verified site once a week. This week the check failed:</p>
      <p style="margin: 0 0 16px 0; padding: 10px 12px; background: #fef3c7; border-radius: 6px;">${safe(detail)}</p>
      <p style="margin: 0 0 12px 0;">Until you verify again, page scans of ${safe(hostname)} do not join its history, and another account can claim the site.</p>
      <p style="margin: 0 0 16px 0;">Put the meta tag, DNS record or file back, then open the site in GenReady and click Verify now.</p>
      <p style="margin: 0 0 16px 0;">
        <a href="${siteUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">Open ${safe(hostname)}</a>
      </p>
      <p style="font-size: 12px; color: #6b7280; margin-top: 24px;">You're receiving this email because ${safe(hostname)} is one of your sites on GenReady.</p>
    </div>
  `;
  const text = [
    `${hostname} is no longer verified`,
    ``,
    `We check every verified site once a week. This week the check failed:`,
    detail,
    ``,
    `Until you verify again, page scans of ${hostname} do not join its history, and another account can claim the site.`,
    `Put the meta tag, DNS record or file back, then open the site in GenReady and click Verify now:`,
    siteUrl,
  ].join('\n');

  try {
    await sendTransactionalEmail({ to, subject, html, text });
  } catch (err) {
    console.warn('[email] sendVerificationLostEmail failed', (err as Error)?.message);
  }
}

export interface SetPasswordPayload {
  to: string;
  /** The site host, shown as plain text (spec R14). */
  host: string;
  link: string;
}

/**
 * The only email a plugin-made account gets (spec 8.2). Throws on a send
 * failure, so the route can log it; the account stays either way.
 */
export async function sendSetPasswordEmail(payload: SetPasswordPayload): Promise<void> {
  const { to, host, link } = payload;
  const subject = 'Set your GenReady password';
  const appHost = new URL(ownAddress()).host;
  const text = [
    'Hi,',
    '',
    `The GenReady plugin on the WordPress site ${host} made a GenReady account for this email address. The site is connected to the account.`,
    '',
    `Set your password to sign in on ${appHost}:`,
    link,
    '',
    'You can also sign in with Google, if this address is your Google account.',
    '',
    'This link works for 7 days. After that, use "Forgot password?" on the sign-in page.',
    '',
    'If this was not you, ignore this email. We delete the account after 30 days.',
    '',
    'GenReady',
  ].join('\n');
  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <p>Hi,</p>
      <p>The GenReady plugin on the WordPress site ${safe(host)} made a GenReady account for this email address. The site is connected to the account.</p>
      <p>Set your password to sign in on ${appHost}:<br><a href="${safe(link)}">${safe(link)}</a></p>
      <p>You can also sign in with Google, if this address is your Google account.</p>
      <p>This link works for 7 days. After that, use "Forgot password?" on the sign-in page.</p>
      <p>If this was not you, ignore this email. We delete the account after 30 days.</p>
      <p>GenReady</p>
    </div>
  `;
  await sendTransactionalEmail({ to, subject, html, text });
}

export interface ScheduledScanFailedPayload {
  to: string;
  url: string;
  /** Why the scan failed, from the report. It can hold text of the scanned site. */
  reason: string;
  reportId: string;
}

/** Instead of the completion email, when the scan failed. */
export async function sendScheduledScanFailedEmail(
  payload: ScheduledScanFailedPayload,
): Promise<void> {
  const { to, url, reason } = payload;
  const reportUrl = `${publicAppUrl()}/report/${payload.reportId}`;
  const manageUrl = `${publicAppUrl()}/scheduled-scans`;

  const displayUrl = url.length > 60 ? url.slice(0, 57) + '...' : url;
  const subject = `Scheduled scan failed: ${displayUrl}`;

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; max-width: 600px;">
      <h2 style="margin-bottom: 8px;">Scheduled scan failed</h2>
      <p style="margin: 0 0 16px 0; color: #4b5563;">
        Your scheduled scan of <strong>${safe(url)}</strong> gave no result.
      </p>
      <p style="margin: 0 0 16px 0; color: #4b5563;">${safe(reason)}</p>

      <p style="margin: 0 0 8px 0;">
        <a href="${reportUrl}"
           style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 16px; border-radius: 6px; font-weight: 600;">
          Open the report
        </a>
      </p>

      <p style="margin: 16px 0 0 0; font-size: 13px; color: #6b7280;">
        <a href="${manageUrl}" style="color: #6b7280;">Manage scheduled scans</a>
      </p>
    </div>
  `;

  const text = [
    `Scheduled scan failed`,
    ``,
    `Your scheduled scan of ${url} gave no result.`,
    ``,
    reason,
    ``,
    `Open the report: ${reportUrl}`,
    `Manage: ${manageUrl}`,
  ].join('\n');

  try {
    await sendTransactionalEmail({ to, subject, html, text });
  } catch (err) {
    console.warn('[email] sendScheduledScanFailedEmail failed', (err as Error)?.message);
  }
}
