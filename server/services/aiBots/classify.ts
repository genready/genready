import { matchBot, outcomeOf, type Outcome } from '@shared/aiBots';
import type { IpLists } from './ipLists';

/** One row of the Cloudflare request log, grouped by the fields below. */
export interface CfRow {
  path: string;
  userAgent: string;
  clientIp: string;
  botCategory: string;
  status: number;
  originStatus: number;
  contentType: string;
  securitySource: string;
  count: number;
  sampleInterval: number;
}

export type Visit =
  | {
      kind: 'confirmed';
      bot: string;
      outcome: Outcome;
      status: number;
      path: string;
      refusedBy: 'cloudflare' | 'server' | null;
      count: number;
    }
  | { kind: 'unconfirmed'; bot: string; count: number };

/**
 * A refusal came from Cloudflare when the origin sent no answer (origin status 0) and
 * Cloudflare names the rule that acted. Cloudflare sends "unknown" for no rule.
 */
function refusedBy(outcome: Outcome, row: CfRow): 'cloudflare' | 'server' | null {
  if (outcome !== 'refused') return null;
  const source = row.securitySource.trim();
  const known = source !== '' && source.toLowerCase() !== 'unknown';
  return row.originStatus === 0 && known ? 'cloudflare' : 'server';
}

/**
 * The visit that one row stands for, or null when the row is no visit of a known bot to a
 * page. A name in the user agent is not proof: the visit is confirmed only when the IP is on
 * the list of that bot, or Cloudflare gives the request a verified bot category.
 */
export function classify(row: CfRow, lists: IpLists): Visit | null {
  const bot = matchBot(row.userAgent);
  if (!bot) return null;
  const outcome = outcomeOf(row);
  if (!outcome) return null;
  const confirmed =
    (bot.ipList !== null && lists.has(bot.ipList, row.clientIp)) || row.botCategory.trim() !== '';
  if (!confirmed) return { kind: 'unconfirmed', bot: bot.id, count: row.count };
  return {
    kind: 'confirmed',
    bot: bot.id,
    outcome,
    status: row.status,
    path: row.path,
    refusedBy: refusedBy(outcome, row),
    count: row.count,
  };
}
