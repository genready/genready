import { z } from 'zod';

/**
 * Help center measurement events, sent through the existing POST /api/events
 * beacon and stored in app_events.
 *
 *   help_search        a settled search on /help and how many articles it
 *                      found. Zero-result queries are articles to write next.
 *   help_search_click  which result of that search was opened, and where it
 *                      ranked. A search that found articles but never gets a
 *                      click is a question the help center only seems to answer.
 *   help_feedback      a "Was this article helpful?" vote.
 *
 * The other events have their fields in shared/analyticsEvents.ts. These are
 * schema-checked instead, because their fields feed an admin report and a
 * search box is where people paste things they should not: the query is
 * length-capped and has email addresses and long digit runs redacted before
 * it is stored.
 */
export const HELP_SEARCH_EVENT = 'help_search';
export const HELP_FEEDBACK_EVENT = 'help_feedback';
export const HELP_SEARCH_CLICK_EVENT = 'help_search_click';

const MAX_QUERY_LENGTH = 100;

/** Minimum query length worth recording; shorter input is still being typed. */
export const MIN_LOGGED_QUERY_LENGTH = 3;

/**
 * The client's form of a query before it is sent: trimmed, lowercased,
 * whitespace collapsed. Search and click events both use it, so the server
 * can pair a click with the search it came from by comparing query text.
 */
export function normalizeSearchQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function redactSearchQuery(query: string): string {
  return query
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\d{6,}/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, MAX_QUERY_LENGTH);
}

const querySchema = z.string().trim().min(1).max(500).transform(redactSearchQuery);
const slugSchema = z
  .string()
  .max(255)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const helpSearchEventSchema = z
  .object({
    query: querySchema,
    results: z.number().int().min(0).max(1000),
  })
  .strict();

export const helpSearchClickEventSchema = z
  .object({
    query: querySchema,
    slug: slugSchema,
    /** 1-based rank of the clicked result. */
    position: z.number().int().min(1).max(1000),
  })
  .strict();

export const helpFeedbackEventSchema = z
  .object({
    slug: slugSchema,
    helpful: z.boolean(),
  })
  .strict();

const HELP_EVENT_SCHEMAS: Record<string, z.ZodTypeAny> = {
  [HELP_SEARCH_EVENT]: helpSearchEventSchema,
  [HELP_FEEDBACK_EVENT]: helpFeedbackEventSchema,
  [HELP_SEARCH_CLICK_EVENT]: helpSearchClickEventSchema,
};

export type HelpEventCheck =
  | { kind: 'not-a-help-event' }
  | { kind: 'valid'; data: Record<string, unknown> }
  | { kind: 'invalid' };

/** Validate and sanitise a help event's data. Other events pass through untouched. */
export function checkHelpEventData(event: string, data: unknown): HelpEventCheck {
  const schema = HELP_EVENT_SCHEMAS[event];
  if (!schema) return { kind: 'not-a-help-event' };
  const parsed = schema.safeParse(data);
  return parsed.success ? { kind: 'valid', data: parsed.data } : { kind: 'invalid' };
}
