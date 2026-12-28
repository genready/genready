export type SiteReportAccess = 'owner' | 'viewer' | null;

interface SharedSite {
  ownerId: string;
  ownerEmail: string;
  /** Set while the owner shares the report of this site. */
  sharedAt: Date | null;
}

/**
 * Accounts in PUBLIC_SITE_REPORT_EMAILS (comma-separated) share every site
 * without a press on "Share": they send reports to people without an account.
 */
function sharesEverySite(ownerEmail: string, publicEmails: string | undefined): boolean {
  return (publicEmails ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(ownerEmail.toLowerCase());
}

/**
 * Who may read a Site Health Report. The owner always. Anyone with the link,
 * with or without an account, while the owner shares the site.
 */
export function siteReportAccess(
  site: SharedSite,
  viewerId: string | undefined,
  publicEmails: string | undefined = process.env.PUBLIC_SITE_REPORT_EMAILS,
): SiteReportAccess {
  if (viewerId && viewerId === site.ownerId) return 'owner';
  return site.sharedAt || sharesEverySite(site.ownerEmail, publicEmails) ? 'viewer' : null;
}

/** What the owner sees in the "Share" window. */
export interface SiteSharing {
  on: boolean;
  /** False when the account shares every site: one site cannot be taken out. */
  canStop: boolean;
}

export function siteSharing(
  sharedAt: Date | null,
  ownerEmail: string,
  publicEmails: string | undefined = process.env.PUBLIC_SITE_REPORT_EMAILS,
): SiteSharing {
  const always = sharesEverySite(ownerEmail, publicEmails);
  return { on: always || sharedAt !== null, canStop: !always && sharedAt !== null };
}
