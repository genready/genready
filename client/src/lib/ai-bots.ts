/**
 * Copy and small pure helpers for the AI bot section (client/src/components/ai-bots/). No React
 * here, so each rule is tested on its own. An error number never stands alone: every status goes
 * through `statusText`.
 */
import { botById, statusText, type AiBotGroup } from '@shared/aiBots';
import type { AiBotLine, AiBotProblem, AiBotRefusedBy, AiBotWarning } from '@shared/aiBotTypes';
import { getPlanLabel, hasFeature, plansWithFeature } from '@shared/plans';
import { formatCount, plural, type CallbackToast } from './search-console';

export const HELP_URL = '/help/ai-bot-visits';

export const COPY = {
  title: 'AI bot visits',
  window: 'Last 28 days',
  loading: 'Loading AI bot visits...',
  loadError: 'Could not load AI bot visits.',
  retry: 'Try again',

  // Plans
  upgradeTitle: 'See which AI bots visit your site',
  upgradeText:
    'GenReady shows which AI bots come, which ones your site refuses and which pages to fix first.',
  seePlans: 'See plans',

  // Connect
  connect: 'Connect Cloudflare',
  connectAnother: 'Connect another account',
  reconnect: 'Reconnect',
  connectScope:
    'The approval covers your whole Cloudflare account. GenReady reads visits only for the sites that you have in GenReady. It cannot change anything in Cloudflare.',
  ownerOnly: 'Only the account owner can connect Cloudflare.',
  accessLost: 'Cloudflare access ended, so GenReady cannot load new visits.',

  // States without numbers
  verifyFirst: 'Verify this site first. GenReady shows bot visits only for sites that you own.',
  verify: 'Verify this site',
  firstLoad:
    'GenReady is loading the visits from Cloudflare. The numbers show here as soon as they arrive.',
  stillLoading: 'GenReady is still loading the last 30 days. The numbers grow until it is done.',
  paused: 'This site is paused, so GenReady does not load new visits.',
  loadFailed: 'The first load did not work. GenReady tries again tonight.',
  noTraffic:
    'This site does not send its traffic through Cloudflare, so there are no visits to show. To change that, set its DNS record to "Proxied" in Cloudflare.',
  noVisits: 'No AI bot visited this site in the last 28 days.',

  // Numbers
  syncError: 'The last update did not work, so these numbers can be a day or more old.',
  warningLabel: 'Warning:',
  howToFix: 'How to fix',
  blockOnPurpose: 'I block this on purpose',
  undo: 'Undo',
  saveFailed: 'Could not save this.',
  saveFailedHelp: 'Try again in a moment.',
  groupEmpty: 'No visits',
  fixTitle: 'Fix these first',
  fixNone: 'No known problems on the pages that these bots visited.',
  open: 'Open',
  scan: 'Scan',
  scanning: 'Starting...',

  // Connections on the page of all sites
  connectionsTitle: 'Cloudflare',
  connectionsIntro: 'See which AI bots visit your sites and which ones your sites refuse.',
  connectionsError: 'Could not load the Cloudflare connections. Try again later.',
  noLinkedSite: 'No linked site',
  disconnect: 'Disconnect',
  disconnectText:
    'GenReady stops reading visits from Cloudflare. This also deletes the bot visits that GenReady stored from this Cloudflare account. Your sites and their reports stay.',
  disconnectFailed: 'Could not disconnect.',
} as const;

export const GROUP_TITLES: readonly { group: AiBotGroup; title: string }[] = [
  { group: 'answers', title: 'Answers a user now' },
  { group: 'search', title: 'AI search' },
  { group: 'training', title: 'Training' },
  { group: 'engines', title: 'Google and Bing' },
];

export function noZoneText(hostname: string): string {
  return `${hostname} is not in the Cloudflare account that you connected. If it is in another account, connect that one too.`;
}

export function connectText(hostname: string): string {
  return `Connect Cloudflare to see which AI bots visit ${hostname}, which ones it refuses and which pages to fix first.`;
}

/** "About" stands once before the numbers of a block when one of its days is an estimate. */
function about(text: string, estimated: boolean): string {
  return estimated ? `About ${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

export function groupsCaption(estimated: boolean): string {
  return about('How often each bot read a page', estimated);
}

/** The table needs a line only for an estimate: its header names the numbers. */
export function pagesCaption(estimated: boolean): string | null {
  return estimated ? about('How many visits each page got', estimated) : null;
}

const SIDE: Record<AiBotRefusedBy, string> = { cloudflare: 'firewall', server: 'server' };

export function warningText(w: AiBotWarning): { title: string; body: string } {
  const visits = plural(w.visits, 'visit', 'visits');
  return {
    title: `Your ${SIDE[w.by]} refuses ${w.bot}`,
    body: about(`${visits} in the last 7 days were ${statusText(w.status)}.`, w.estimated),
  };
}

export interface LineParts {
  label: string;
  /** Null when the words say everything. */
  count: number | null;
  note: string | null;
}

/** One bot of a group. Nothing warns about a training bot, so its text names who refuses it. */
export function lineParts(l: AiBotLine): LineParts {
  const bot = botById(l.bot);
  const label = bot?.label ?? l.bot;
  // The labels of 2 Claude bots are the same, and the mark is for one of them: use the id.
  if (l.block === 'intentional') return { label: l.bot, count: null, note: 'blocked on purpose' };
  if (l.block === 'robots') return { label, count: null, note: 'blocked by your robots.txt' };
  if (l.refused === 0) return { label, count: l.read, note: null };
  const by = bot?.group === 'training' && l.refusedBy ? ` by your ${SIDE[l.refusedBy]}` : '';
  return l.read === 0
    ? { label, count: null, note: `refused${by}` }
    : { label, count: l.read, note: `(${formatCount(l.refused)} refused${by})` };
}

export function lineText(l: AiBotLine): string {
  const { label, count, note } = lineParts(l);
  return [label, count === null ? null : formatCount(count), note].filter(Boolean).join(' ');
}

export function problemText(p: AiBotProblem): string {
  if (p.kind === 'status') return statusText(p.status);
  if (p.kind === 'issues') return plural(p.count, 'open issue', 'open issues');
  return 'Not scanned';
}

/** The names of the bots, each once: 2 bots of one company can have the same name. */
export function botNames(ids: string[]): string {
  return [...new Set(ids.map((id) => botById(id)?.label ?? id))].join(', ');
}

export function unconfirmedText(count: number, estimated: boolean): string {
  const end = count === 1 ? 'It is not counted.' : 'They are not counted.';
  const visits = plural(count, 'visit', 'visits');
  return about(`${visits} used a bot name but could not be confirmed. ${end}`, estimated);
}

// --- Plans ---

interface Viewer {
  user: { plan?: string } | null | undefined;
  isAdmin: boolean;
  account?: { role: string; plan: string | null } | null;
}

/**
 * 'full': the plan of the account has the feature. 'upgrade': it does not, and a customer can buy
 * a plan that has it. 'none': no plan on sale has it, so nothing shows and no request goes out.
 * For a team member only the plan of the owner counts, as on the server.
 */
export function aiBotAccess({ user, isAdmin, account }: Viewer): 'full' | 'upgrade' | 'none' {
  if (!user) return 'none';
  const plan = account?.plan ?? user.plan;
  const adminOwner = isAdmin && account?.role !== 'member';
  if (adminOwner || hasFeature(plan, 'analytics.aiBots')) return 'full';
  return upgradeOrNone();
}

export function upgradeOrNone(): 'upgrade' | 'none' {
  return plansWithFeature('analytics.aiBots').length > 0 ? 'upgrade' : 'none';
}

/** "Pro and Agency": the sizes of a plan have the same label, so the list drops repeats. */
export function soldPlanNames(): string {
  const labels = new Set(plansWithFeature('analytics.aiBots').map(getPlanLabel));
  return new Intl.ListFormat('en-US', { type: 'conjunction' }).format(labels);
}

// --- Connect ---

/** The connect route is a browser redirect to Cloudflare, not a JSON call. */
export function startCloudflareConnect(domainId?: string): void {
  const query = domainId ? `?domain=${encodeURIComponent(domainId)}` : '';
  window.location.assign(`/api/cloudflare/connect${query}`);
}

export const CALLBACK_PARAMS = ['cf', 'linked', 'reason'] as const;

const FAILED: Record<string, Pick<CallbackToast, 'title' | 'description'>> = {
  state: {
    title: 'Could not connect Cloudflare.',
    description: 'The connection took too long or started in another window. Connect again.',
  },
  denied: {
    title: 'Cloudflare is not connected.',
    description:
      'The approval on the Cloudflare screen did not finish. Connect again to approve it.',
  },
  scope: {
    title: 'Cloudflare did not give the access that GenReady needs.',
    description: 'Connect again and approve everything on the Cloudflare screen.',
  },
  // The connection can still appear after this answer, so the text does not say what was stored.
  exchange: {
    title: 'Cloudflare did not finish the connection.',
    description: 'Try again in a minute.',
  },
};

function connectedToast(linked: string | null): CallbackToast {
  if (linked === null) {
    return {
      title: 'Cloudflare connected.',
      description: 'GenReady is still linking your sites. Reload this page in a minute.',
    };
  }
  const count = Number(linked) || 0;
  if (count > 0) {
    return { title: `Cloudflare connected. ${plural(count, 'site', 'sites')} linked.` };
  }
  return {
    title: 'Cloudflare connected.',
    description: 'None of your verified sites is in this Cloudflare account.',
  };
}

/** The toast for the `?cf=` that the OAuth callback adds to the address. */
export function cloudflareToast(params: URLSearchParams): CallbackToast | null {
  const cf = params.get('cf');
  if (cf === 'connected') return connectedToast(params.get('linked'));
  if (cf !== 'error') return null;
  const reason = params.get('reason') ?? '';
  if (reason === 'sync') {
    return {
      title: 'Cloudflare is connected, but your sites could not be linked yet.',
      description: 'GenReady tries again tonight.',
    };
  }
  const known = Object.hasOwn(FAILED, reason) ? FAILED[reason] : null;
  return { ...(known ?? { title: 'Could not connect Cloudflare.' }), variant: 'destructive' };
}
