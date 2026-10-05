/**
 * Every user-facing string for the Markdown for agents check, in ASD-STE100.
 * Server messages, report rows, site fix text and the registry description
 * all read from here, so one review covers all of them.
 * Spec: docs/superpowers/specs/2026-10-04-markdown-for-agents-design.md (5.1, 5.2, 6.2)
 */
import type { MarkdownForAgentsDetails, MarkdownReason, MarkdownWarning } from '../agentReadiness';
import type { MarkdownCoverage } from '../siteChecks';

export const MD_CHECK_NAME = 'Markdown for agents';
export const MD_HELP_PATH = '/help/markdown-content-negotiation';
export const MD_SETUP_LINK_TEXT = 'Open the setup guide';
const MD_RESULT_LINK_TEXT = 'Read what this result means';

/** Results whose fix is "set it up": they go to the platform guides. */
const SETUP_REASONS: ReadonlySet<MarkdownReason> = new Set(['html_returned']);
/** Results where we could not do the check share one row in the article. */
const CHECK_FAILED_REASONS: ReadonlySet<MarkdownReason> = new Set([
  'timeout',
  'fetch_error',
  'unsafe_redirect',
]);

/**
 * The help article link for one result. The anchors are the `id`s of the
 * results-table rows and the platform guides heading in the
 * `markdown-content-negotiation` article (scripts/seed-data).
 */
export function mdHelpLink(details: MarkdownForAgentsDetails | null): {
  href: string;
  text: string;
} {
  const setup = { href: `${MD_HELP_PATH}#platform-guides`, text: MD_SETUP_LINK_TEXT };
  if (!details) return setup;
  let anchor: string | null = null;
  if (details.reason) {
    if (SETUP_REASONS.has(details.reason)) return setup;
    anchor = CHECK_FAILED_REASONS.has(details.reason)
      ? 'reason-check-failed'
      : `reason-${details.reason.replace(/_/g, '-')}`;
  } else if (details.source === 'alternate') {
    anchor = 'reason-alternate';
  } else if (details.warnings.includes('vary_missing')) {
    anchor = 'reason-vary-missing';
  }
  return anchor ? { href: `${MD_HELP_PATH}#${anchor}`, text: MD_RESULT_LINK_TEXT } : setup;
}

export const MD_ROW_VALUES = {
  negotiation: 'Served as markdown',
  alternate: 'Served via .md link',
  not_detected: 'Not served',
  unknown: 'Check failed',
} as const;

export const MD_VARY_NOTE = 'Vary header missing';

export const MD_REGISTRY_DESCRIPTION =
  'This check asks your page for markdown. It passes when your server sends a markdown version, or when the page has a working .md link. Bonus only: it adds +1 to your total score and never removes points.';

const DETECTED_NEGOTIATION =
  'Your server sends a markdown version of this page when an AI agent asks for it.';
const DETECTED_ALTERNATE =
  'This page has a .md link to a markdown version. AI agents can find it. Markdown negotiation at the same URL is better, because AI agents do not have to find the link first.';
const GENERIC_NOT_DETECTED = 'Your server did not send a markdown version of this page.';
const GENERIC_UNKNOWN = 'We could not do the check.';

type D = Pick<MarkdownForAgentsDetails, 'status' | 'contentType' | 'alternateUrl'>;

const REASON_MESSAGES: Record<MarkdownReason, (d: D) => string> = {
  http_error: (d) =>
    `Your server sent ${d.status != null ? `status ${d.status}` : 'an error status'} when we asked for markdown. Your server must send status 200.`,
  html_returned: () => 'Your server sent HTML. It did not send a markdown version of this page.',
  wrong_content_type: (d) =>
    `Your server sent the Content-Type header ${d.contentType ?? '(empty)'}. AI agents look for text/markdown.`,
  html_labelled_markdown: () =>
    'Your server sent text/markdown in the Content-Type header, but the body is HTML.',
  empty_body: () => 'Your server sent text/markdown, but the body is empty or too short.',
  alternate_broken: (d) =>
    `This page has a .md link to ${d.alternateUrl ?? 'a URL'}, but that URL does not send markdown.`,
  timeout: () => 'Your server did not reply in 3 seconds. We could not do the check.',
  unsafe_redirect: () =>
    'Your server sent a redirect to an address that we do not open. We could not do the check.',
  fetch_error: () => 'We could not connect to your server. We could not do the check.',
};

export const MD_WARNING_MESSAGES: Record<MarkdownWarning, string> = {
  vary_missing:
    'Your server does not send Vary: Accept. A CDN can then send markdown to people, or HTML to AI agents.',
};

/** Short reason labels for the site report's failing-pages list. */
export const MD_REASON_SHORT: Record<MarkdownReason, string> = {
  http_error: 'the server sends an error status',
  html_returned: 'the server sends HTML',
  wrong_content_type: 'the Content-Type header is wrong',
  html_labelled_markdown: 'the server sends HTML as text/markdown',
  empty_body: 'the markdown body is empty',
  alternate_broken: 'the .md link does not work',
  timeout: 'the server did not reply',
  fetch_error: 'we could not connect',
  unsafe_redirect: 'the redirect target is not public',
};

export function mdResultMessage(
  status: 'detected' | 'not_detected' | 'unknown',
  details: MarkdownForAgentsDetails | null,
): string {
  if (status === 'detected') {
    return details?.source === 'alternate' ? DETECTED_ALTERNATE : DETECTED_NEGOTIATION;
  }
  if (!details?.reason) return status === 'unknown' ? GENERIC_UNKNOWN : GENERIC_NOT_DETECTED;
  return REASON_MESSAGES[details.reason](details);
}

const STEPS_SETUP = [
  'Find your platform in the setup guide. Some platforms need one setting only.',
  'On Cloudflare (Pro plan and higher), turn on Markdown for Agents.',
  'On other platforms, send the markdown version when the Accept header contains text/markdown.',
];

const STEPS_RETRY = [
  'Do a check that the page opens from a public network.',
  'Scan the page again.',
];

const FIX_STEPS: Record<MarkdownReason, string[]> = {
  html_returned: STEPS_SETUP,
  wrong_content_type: [
    'Set the Content-Type header to text/markdown; charset=utf-8.',
    'Do not use text/x-markdown or text/plain.',
  ],
  html_labelled_markdown: [
    'Do a check of the response body. It must be markdown, not HTML.',
    'Convert the main page content to markdown before you send it.',
  ],
  empty_body: [
    'Send the full main content: the title, headings, text, lists, tables and links.',
    'Do not send the navigation, the footer or the widgets.',
  ],
  http_error: [
    'Do a check of the server rule for the Accept header.',
    'The rule must send status 200 and the markdown version.',
  ],
  alternate_broken: [
    'Open the .md link URL.',
    'Do a check that it sends status 200 and Content-Type: text/markdown.',
    'If you do not use the file, remove the .md link from the page.',
  ],
  timeout: STEPS_RETRY,
  fetch_error: STEPS_RETRY,
  unsafe_redirect: STEPS_RETRY,
};

const STEPS_ALTERNATE = [
  'Send the markdown version at the page URL when the Accept header contains text/markdown.',
  'Keep the .md link. Some AI agents use it.',
];

const STEPS_VARY = [
  'Add Vary: Accept to the markdown response.',
  'Add Vary: Accept to the HTML response too.',
];

/**
 * Fix steps for one page result. Empty for a clean negotiation pass. Old
 * reports without details get the setup steps.
 */
export function mdFixSteps(details: MarkdownForAgentsDetails | null): string[] {
  if (!details) return STEPS_SETUP;
  if (details.reason) return FIX_STEPS[details.reason];
  const steps: string[] = [];
  if (details.source === 'alternate') steps.push(...STEPS_ALTERNATE);
  if (details.warnings.includes('vary_missing')) steps.push(...STEPS_VARY);
  return steps;
}

/** "1 page" / "12 pages". */
function pages(n: number): string {
  return `${n} ${n === 1 ? 'page' : 'pages'}`;
}

export type MdSiteFixArgs =
  | { state: 'none' }
  | { state: 'partial'; failing: number; checked: number; topReason?: MarkdownReason }
  | { state: 'vary' }
  | { state: 'complete' };

export function mdSiteFix(args: MdSiteFixArgs): string {
  switch (args.state) {
    case 'none':
      return 'Send a markdown version of your pages when an AI agent asks for it. Find your platform in the setup guide.';
    case 'partial': {
      const verb = args.failing === 1 ? 'does not' : 'do not';
      const text = `${args.failing} of ${pages(args.checked)} ${verb} send a markdown version. Your setup can apply to some routes only. Find the routes that the setup does not include.`;
      return args.topReason
        ? `${text} The most frequent problem: ${MD_REASON_SHORT[args.topReason]}.`
        : text;
    }
    case 'vary':
      return 'Add Vary: Accept to the HTML response and to the markdown response. Without it, a CDN can send the wrong version.';
    case 'complete':
      return '';
  }
}

export function mdCoverageSummary(c: MarkdownCoverage): string[] {
  const alternate = c.viaAlternatePages > 0 ? ` (${c.viaAlternatePages} via .md link)` : '';
  const lines =
    c.checkedPages > 0
      ? [`Served on ${c.servedPages} of ${pages(c.checkedPages)}${alternate}.`]
      : [];
  if (c.medianSavingsPct != null && c.medianSavingsPct > 0) {
    lines.push(`Markdown is ${c.medianSavingsPct}% smaller than HTML (median).`);
  }
  if (c.unknownPages > 0) lines.push(`We could not do the check on ${pages(c.unknownPages)}.`);
  return lines;
}
