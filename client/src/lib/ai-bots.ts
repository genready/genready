/**
 * Copy and small pure helpers for the AI bot section (client/src/components/ai-bots/). No React
 * here, so each rule is tested on its own. The texts about the numbers are in shared/aiBotText.ts,
 * because the MCP tool uses them too.
 */
import { botById } from '@shared/aiBots';
import { AI_BOT_TEXT } from '@shared/aiBotText';
import { getPlanLabel, hasFeature, plansWithFeature } from '@shared/plans';
import { formatCount, plural } from '@shared/numberText';
import type { CallbackToast } from './search-console';

export {
  GROUP_TITLES,
  groupsCaption,
  lineParts,
  lineText,
  noVisitsText,
  oldEndOf,
  pagesCaption,
  problemText,
  showsPages,
  unconfirmedText,
  waitsInPause,
  warningText,
  windowText,
} from '@shared/aiBotText';

export const HELP_URL = '/help/ai-bot-visits';

export const COPY = {
  ...AI_BOT_TEXT,
  title: 'AI bot visits',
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
  readGuide: 'Read the guide to AI bot visits',
  ownerOnly: 'Only the account owner can connect Cloudflare.',

  // States without numbers
  verify: 'Verify this site',
  firstLoad:
    'GenReady is loading the visits from Cloudflare. The numbers show here as soon as they arrive.',
  loadingMissed: 'GenReady is loading the days it missed.',
  loadFailed: 'The first load did not work. GenReady tries again tonight.',

  // Numbers
  warningLabel: 'Warning:',
  howToFix: 'How to fix',
  blockOnPurpose: 'I block this on purpose',
  undo: 'Undo',
  saveFailed: 'Could not save this.',
  saveFailedHelp: 'Try again in a moment.',
  groupEmpty: 'No visits',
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

export function noZoneText(hostname: string): string {
  return `GenReady found no zone for ${hostname} in your connected Cloudflare accounts. The site may be in another account, or it may not use Cloudflare. GenReady checks again every night.`;
}

export function connectText(hostname: string): string {
  return `Connect Cloudflare to see which AI bots visit ${hostname}, which ones it refuses and which pages to fix first. The site must use the Cloudflare proxy.`;
}

/** The names of the bots, each once: 2 bots of one company can have the same name. */
export function botNames(ids: string[]): string {
  return [...new Set(ids.map((id) => botById(id)?.label ?? id))].join(', ');
}

// --- Plans ---

interface Viewer {
  user: { plan?: string } | null | undefined;
  isAdmin: boolean;
  account?: { role: string; plan: string | null } | null;
}

/**
 * 'full': the plan of the account has the feature. 'upgrade': it does not, and every paid plan
 * has it. 'none': nobody is signed in, so nothing shows and no request goes out.
 * For a team member only the plan of the owner counts, as on the server.
 */
export function aiBotAccess({ user, isAdmin, account }: Viewer): 'full' | 'upgrade' | 'none' {
  if (!user) return 'none';
  const plan = account?.plan ?? user.plan;
  const adminOwner = isAdmin && account?.role !== 'member';
  return adminOwner || hasFeature(plan, 'analytics.aiBots') ? 'full' : 'upgrade';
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

export const CALLBACK_PARAMS = ['cf', 'linked', 'already', 'paused', 'reason'] as const;

const FAILED: Record<string, Pick<CallbackToast, 'title' | 'description'>> = {
  state: {
    title: 'Could not connect Cloudflare.',
    description: 'The connection took too long or started in another window. Connect again.',
  },
  denied: {
    title: 'The new Cloudflare connection was not made.',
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

/**
 * `already`: the sites of this account that another connected account links. `paused`: its paused
 * sites. The server sends one of the two at most, and only when it linked no site.
 */
function connectedToast(params: URLSearchParams): CallbackToast {
  const linked = params.get('linked');
  if (linked === null) {
    return {
      title: 'Cloudflare is connected.',
      description: 'GenReady is looking for your sites in this account.',
    };
  }
  const count = Number(linked) || 0;
  if (count > 0) {
    return { title: `Cloudflare connected. ${plural(count, 'site', 'sites')} linked.` };
  }
  const elsewhere = Number(params.get('already')) || 0;
  if (elsewhere > 0) {
    const they = elsewhere === 1 ? 'It is' : 'They are';
    return {
      title: 'Cloudflare connected.',
      description: `This account covers ${formatCount(elsewhere)} of your sites. ${they} connected through another account already.`,
    };
  }
  const paused = Number(params.get('paused')) || 0;
  if (paused > 0) {
    const [are, they, their] = paused === 1 ? ['is', 'It is', 'its'] : ['are', 'They are', 'their'];
    return {
      title: 'Cloudflare connected.',
      description: `${formatCount(paused)} of your sites ${are} in this Cloudflare account. ${they} paused, so GenReady does not load ${their} visits.`,
    };
  }
  return {
    title: 'Cloudflare connected.',
    description: 'None of your verified sites is in this Cloudflare account.',
  };
}

/** The toast for the `?cf=` that the OAuth callback adds to the address. */
export function cloudflareToast(params: URLSearchParams): CallbackToast | null {
  const cf = params.get('cf');
  if (cf === 'connected') return connectedToast(params);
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
