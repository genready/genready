/**
 * Payload types of the AI bot visits of a site (server/services/aiBots/view.ts), shared by the
 * server and the client. Types only: nothing here runs.
 * Not under shared/schemas/, because drizzle-kit reads every file there.
 */
import type { AiBotGroup } from './aiBots';

/**
 * 'linking': the server is about to link the site to its zone, or can still find one.
 * 'no_zone': no zone of a connected account matches the site.
 * 'load_failed': the first load stopped or cannot run, and no day is stored.
 */
export type AiBotState =
  | 'unverified'
  | 'not_connected'
  | 'linking'
  | 'no_zone'
  | 'loading'
  | 'load_failed'
  | 'no_traffic'
  | 'ok';

/** Who refused the bot: a rule of Cloudflare or the server of the site. */
export type AiBotRefusedBy = 'cloudflare' | 'server';

/** A bot that the site refuses too often, in the last 7 days of the range. */
export interface AiBotWarning {
  bot: string;
  /** Refused visits in the 7 days. */
  visits: number;
  /** The HTTP status that the refused bot got. The client writes the words. */
  status: number;
  by: AiBotRefusedBy;
  /** One of the 7 days is an estimate. */
  estimated: boolean;
}

/** The confirmed visits of one bot in the range. */
export interface AiBotLine {
  bot: string;
  read: number;
  refused: number;
  refusedBy: AiBotRefusedBy | null;
  /** Not found and server errors. */
  errors: number;
  block: 'none' | 'robots' | 'intentional';
}

/** 'status': bots got this error, and no bot read the page on a later day. */
export type AiBotProblem =
  { kind: 'issues'; count: number } | { kind: 'status'; status: number } | { kind: 'not_scanned' };

/** One page of "Fix these first". */
export interface AiBotPage {
  url: string;
  /** Confirmed visits that the site did not refuse, without Google and Bing. */
  visits: number;
  /** The bots of these visits. */
  bots: string[];
  problem: AiBotProblem;
  reportId?: string;
}

export interface AiBotView {
  state: AiBotState;
  /** Cloudflare gives no access any more: the owner must connect again. */
  accessLost: boolean;
  /** The last sync failed for another reason. */
  syncError: boolean;
  /** The first load still runs, so the numbers grow. Also true when some days are stored. */
  historyLoading: boolean;
  /** Over the site limit of the plan: the server loads no new visits. */
  paused: boolean;
  /** The range ends before the newest days that a normal night has, so the client shows its end. */
  outdated: boolean;
  /** One of the 28 days is an estimate. */
  estimated: boolean;
  /** The 28 days (inclusive, UTC) of the numbers. Null in every state but 'ok'. */
  range: { start: string; end: string } | null;
  warnings: AiBotWarning[];
  /** Only groups with a bot that came. */
  groups: { group: AiBotGroup; bots: AiBotLine[] }[];
  pages: AiBotPage[];
  /** Visits that used a bot name and could not be confirmed. No other number has them. */
  unconfirmed: number;
}

/** One Cloudflare approval of the account, with the sites (zones) that it gives access to. */
export interface CloudflareConnectionView {
  id: string;
  label: string;
  status: 'active' | 'revoked';
  zones: { name: string; domainIds: string[] }[];
}
