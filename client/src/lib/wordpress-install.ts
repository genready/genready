/**
 * What the /wordpress page offers as "install", depending on whether the
 * plugin is listed in the WordPress.org plugin directory yet.
 *
 * Before the listing exists the page must not offer a download: the primary
 * call to action goes to the scanner on the home page, and the GitHub source
 * is the secondary link. After the listing exists, one flag in
 * client/src/pages/wordpress.tsx switches the page to the WordPress.org link
 * and the install steps.
 */

export interface InstallLink {
  label: string;
  href: string;
  /** True for a link that leaves genready.ai (plain <a>, not a wouter Link). */
  external: boolean;
}

export interface InstallState {
  primary: InstallLink;
  secondary: InstallLink;
  /** One sentence on where the plugin is available. */
  status: string;
  /** Install steps inside WordPress. Empty while there is nothing to install from. */
  steps: string[];
}

export interface InstallStateInput {
  live: boolean;
  wpOrgUrl: string;
  sourceUrl: string;
}

const CHECK_A_PAGE: InstallLink = { label: 'Check a page now', href: '/', external: false };

/** Steps from the plugin readme, Installation section. */
const INSTALL_STEPS: readonly string[] = [
  'In WordPress, open Plugins → Add New.',
  'Search for "GenReady".',
  'Click Install, then Activate.',
  'Open Settings → GenReady and click "Check AI readiness".',
];

export function wordpressInstallState({
  live,
  wpOrgUrl,
  sourceUrl,
}: InstallStateInput): InstallState {
  if (live) {
    return {
      primary: { label: 'Get it on WordPress.org', href: wpOrgUrl, external: true },
      secondary: CHECK_A_PAGE,
      status: 'GenReady is free in the WordPress.org plugin directory.',
      steps: [...INSTALL_STEPS],
    };
  }
  return {
    primary: CHECK_A_PAGE,
    secondary: { label: 'Source code on GitHub', href: sourceUrl, external: true },
    status:
      'The plugin is coming to the WordPress.org plugin directory. The source code is on GitHub now.',
    steps: [],
  };
}
