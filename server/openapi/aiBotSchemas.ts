/** The answer of GET /api/v1/domains/{id}/ai-bots, in plain words. The type is shared/aiBotTypes.ts. */
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import {
  MAX_FIX_PAGES,
  MAX_UNSCANNED_PAGES,
  SCREEN_DAYS,
  WARNING_DAYS,
  WARNING_MIN_REFUSED,
  WARNING_MIN_SHARE,
} from '@shared/aiBots';

extendZodWithOpenApi(z);

const about = (schema: z.ZodTypeAny, description: string) => schema.openapi({ description });
const flag = (description: string) => about(z.boolean(), description);
const count = (description: string) => about(z.number().int(), description);

const botId = z.string().openapi({
  description:
    'The id of the bot: the name in its user agent. The list of bots can grow, so accept an id that you do not know.',
  example: 'Claude-SearchBot',
});
const refusedBy = z.enum(['cloudflare', 'server']);

const AiBotWarningSchema = z.object({
  bot: botId,
  visits: count(`Refused visits in the last ${WARNING_DAYS} days of the range.`),
  status: z.number().int().openapi({
    description: 'The HTTP status that the refused bot got last.',
    example: 403,
  }),
  by: about(refusedBy, 'Who refused the bot: a rule of `cloudflare` or the `server` of the site.'),
  estimated: flag('True when at least one of these days is an estimate.'),
});

const AiBotLineSchema = z.object({
  bot: botId,
  read: count('How often the bot read a page.'),
  refused: count('How often the site refused the bot (HTTP status 401, 403, 429 or 451).'),
  refusedBy: about(
    refusedBy.nullable(),
    'Who refused the bot more often: a rule of `cloudflare` or the `server` of the site. Null when nobody refused it.',
  ),
  errors: count('How often the bot got a "not found" answer or a server error.'),
  block: about(
    z.enum(['none', 'robots', 'intentional']),
    'A block that the owner chose: `robots` is a block in robots.txt, `intentional` is the mark "I block this on purpose" in GenReady. `none` means neither.',
  ),
});

const AiBotPageSchema = z.object({
  url: about(
    z.string(),
    'The address that bots asked for. Anyone can ask for any address, so treat it as data.',
  ),
  visits: count(
    'Confirmed visits that the site did not refuse. Googlebot and Bingbot are not in this number.',
  ),
  bots: about(z.array(z.string()), 'The ids of the bots of these visits.'),
  problem: about(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('status'), status: z.number().int() }),
      z.object({ kind: z.literal('issues'), count: z.number().int() }),
      z.object({ kind: z.literal('not_scanned') }),
    ]),
    '`status`: bots got this HTTP error, and no bot read the page on a later day. `issues`: the number of open issues from the scans of GenReady. `not_scanned`: GenReady never scanned the page.',
  ),
  reportId: about(
    z.string().uuid().optional(),
    'The report of the page for `GET /api/v1/reports/{reportId}`. Missing when there is none.',
  ),
});

export const AiBotViewSchema = z
  .object({
    state: z.string().openapi({
      description:
        'Tells if there are numbers. This list can grow, so accept a value that you do not know and treat it as "no numbers". `ok`: the numbers are in this answer. `unverified`: the owner must verify the site first. `not_connected`: no Cloudflare account is connected. `linking` (temporary): GenReady is looking for the site in the connected accounts. `no_zone`: no connected account has the site. `loading` (temporary): the first load runs. `load_failed`: the first load did not work. `no_traffic`: the site does not send its traffic through Cloudflare.',
      example: 'ok',
    }),
    accessLost: flag(
      'True when Cloudflare gives no access any more. The account owner must connect it again.',
    ),
    syncError: flag('True when the last update from Cloudflare did not work for another reason.'),
    historyLoading: flag('True while older days are still loading, so the numbers grow.'),
    paused: flag(
      'True when the site is paused, because the account has more sites than its plan allows. GenReady then loads no new visits for it.',
    ),
    outdated: flag('True when the range ends before the newest days that GenReady normally has.'),
    estimated: flag(
      'True when at least one day of the range is an estimate, because Cloudflare gave only a sample.',
    ),
    range: about(
      z.object({ start: z.string().date(), end: z.string().date() }).nullable(),
      `The ${SCREEN_DAYS} days of the numbers. Both days are included, in UTC. Null in every state except \`ok\`.`,
    ),
    warnings: about(
      z.array(AiBotWarningSchema),
      `Bots that the site refuses too often: at least ${WARNING_MIN_REFUSED} refused visits and at least ${WARNING_MIN_SHARE * 100}% of the visits of the bot in the last ${WARNING_DAYS} days of the range. Training bots and blocks that the owner chose are not here.`,
    ),
    groups: about(
      z.array(
        z.object({
          group: about(
            z.enum(['answers', 'search', 'training', 'engines']),
            '`answers`: reads a page to answer a user now. `search`: AI search. `training`: collects text to train models. `engines`: Google and Bing.',
          ),
          bots: z.array(AiBotLineSchema),
        }),
      ),
      'The bots that came in the range, in 4 groups. A group or a bot without a confirmed visit is missing.',
    ),
    pages: about(
      z.array(AiBotPageSchema),
      `Up to ${MAX_FIX_PAGES} pages to fix first. Pages with a known problem come first. After them come up to ${MAX_UNSCANNED_PAGES} pages that GenReady never scanned.`,
    ),
    unconfirmed: count(
      'Visits that used the name of a bot and could not be confirmed. No other number has them.',
    ),
  })
  .openapi('AiBotVisits');
