/** The answer of GET /api/v1/domains/{id}/visibility. The type is VisibilityResults in shared/aiVisibilityTypes.ts. */
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { AI_ENGINES, PROMPT_GROUPS } from '@shared/aiTracking';

extendZodWithOpenApi(z);

const about = (schema: z.ZodTypeAny, description: string) => schema.openapi({ description });
const day = (description: string) =>
  z.string().openapi({ description: `${description} Format: YYYY-MM-DD, in UTC.` });
const percent = (description: string) =>
  about(z.number().nullable(), `${description} 0 to 100. Null when no answer counts.`);
const count = (description: string) => about(z.number().int(), description);

const engine = z.enum(AI_ENGINES);
const WAITING_FOR = ['verification', 'start', 'start_limit', 'delayed'] as const;

const EngineWeekSchema = z.object({
  engine,
  answers: count('The answers behind the percentages.'),
  mentionedPct: percent('The share of the answers that name the brand.'),
  citedPct: percent('The share of the answers that link to the site.'),
  aioPresentPct: about(
    z.number().nullable(),
    'Only for `aioverview`: the share of the searches for which Google showed an AI Overview. Null for the other engines.',
  ),
});

const WeekSchema = z
  .object({
    weekStart: day('The Monday of the week.'),
    answers: count('The answers behind the percentages. Prompts with the brand name do not count.'),
    mentionedPct: percent('The share of the answers that name the brand.'),
    citedPct: percent('The share of the answers that link to the site.'),
    lowPct: about(
      z.number().nullable(),
      'The lowest `mentionedPct` of one day. Null with fewer than 2 days of checks.',
    ),
    highPct: about(
      z.number().nullable(),
      'The highest `mentionedPct` of one day. Null with fewer than 2 days of checks.',
    ),
    runDays: count('The days of checks in this week.'),
    engines: z.array(EngineWeekSchema),
    branded: about(
      z.object({ answers: z.number().int(), mentionedPct: z.number().nullable() }).nullable(),
      'The prompts with the brand name, counted separately. Null when the week has none.',
    ),
  })
  .openapi('VisibilityWeek');

const PromptResultSchema = z
  .object({
    date: day('The day of the answer.'),
    result: z.enum(['named', 'cited', 'named_cited', 'not_named', 'no_aio', 'failed']).openapi({
      description:
        '`named`: the answer names the brand. `cited`: it links to the site and does not name the brand. `no_aio`: Google showed no AI Overview. `failed`: no usable answer.',
    }),
  })
  .nullable();

const latest = Object.fromEntries(AI_ENGINES.map((name) => [name, PromptResultSchema])) as Record<
  (typeof AI_ENGINES)[number],
  typeof PromptResultSchema
>;

export const VisibilityResultsSchema = z
  .object({
    state: z.enum(['not_set_up', 'draft', 'active', 'paused']).openapi({
      description:
        '`not_set_up`: the owner did not review the prompts yet. `draft`: the tracking did not start yet.',
    }),
    nextCheck: day('The next day of checks. Null when none is planned.').nullable(),
    waitingFor: z
      .enum(WAITING_FOR)
      .nullable()
      .openapi({
        // A strict client checks `enum` also for null.
        enum: [...WAITING_FOR, null],
        description:
          'Why no new answers come. `verification`: the owner must verify the site. `start`: the tracking starts by itself. `start_limit`: the account reached its limit of new sites in 30 days. `delayed`: GenReady makes no checks now, also for the state `paused`. Null when checks run or nothing is set up.',
      }),
    latestWeek: WeekSchema.nullable(),
    series: about(
      z.array(WeekSchema),
      'The weeks of the range, the oldest first. Weeks without checks have no entry, and `answers` can be 0.',
    ),
    topSources: about(
      z.array(z.object({ host: z.string(), count: z.number().int() })),
      'The hosts that the most answers of `latestWeek` cite. `count` is the number of answers.',
    ),
    fixes: about(
      z.array(z.object({ date: z.string(), ruleIds: z.array(z.string()) })),
      'The days on which GenReady verified a fix on the site, with the rules.',
    ),
    promptChanges: about(
      z.array(z.string()),
      'The days on which a prompt was added, changed or removed. Weeks before and after such a day are not fully comparable.',
    ),
    prompts: about(
      z.array(
        z.object({
          text: z.string(),
          group: z.enum(PROMPT_GROUPS),
          branded: z.boolean(),
          latest: z.object(latest),
        }),
      ),
      'The prompts, each with its newest finished answer on every engine. Null when an engine has no answer yet.',
    ),
  })
  .openapi('VisibilityResults');
