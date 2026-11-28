export type SiteReportAccess = 'owner' | 'viewer' | null;

/**
 * Who may read a Site Health Report. The owner always. Anyone with the link
 * when the owner's email is in PUBLIC_SITE_REPORT_EMAILS (comma-separated):
 * those accounts share reports with people who have no GenReady account.
 * shortcut: one env allowlist covers all of an account's sites; replace it
 * with a per-site share toggle when customers ask for public links.
 */
export function siteReportAccess(
  ownerId: string,
  ownerEmail: string,
  viewerId: string | undefined,
  publicEmails: string | undefined = process.env.PUBLIC_SITE_REPORT_EMAILS,
): SiteReportAccess {
  if (viewerId && viewerId === ownerId) return 'owner';
  const allow = (publicEmails ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allow.includes(ownerEmail.toLowerCase()) ? 'viewer' : null;
}
