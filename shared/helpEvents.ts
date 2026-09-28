import { z } from 'zod';

/**
 * Help center measurement events, sent through the existing POST /api/events
 * beacon and stored in app_events.
 *
 *   help_search    a settled search on /help and how many articles it found.
 *                  Zero-result queries are the list of articles to write next.
 *   help_feedback  a "Was this article helpful?" vote.
 *
 * /api/events accepts arbitrary `data` for its other events. These two are
 * schema-checked instead, because their fields feed an admin report and a
 * search box is where people paste things they should not: the query is
 * length-capped and has email addresses and long digit runs redacted before
 * it is stored.
 */
export const HELP_SEARCH_EVENT = 'help_search';
export const HELP_FEEDBACK_EVENT = 'help_feedback';

const MAX_QUERY_LENGTH = 100;

export function redactSearchQuery(query: string): string {
  return query
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/\d{6,}/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, MAX_QUERY_LENGTH);
}

export const helpSearchEventSchema = z
  .object({
    query: z.string().trim().min(1).max(500).transform(redactSearchQuery),
    results: z.number().int().min(0).max(1000),
  })
  .strict();

export const helpFeedbackEventSchema = z
  .object({
    slug: z
      .string()
      .max(255)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    helpful: z.boolean(),
  })
  .strict();

const HELP_EVENT_SCHEMAS: Record<string, z.ZodTypeAny> = {
  [HELP_SEARCH_EVENT]: helpSearchEventSchema,
  [HELP_FEEDBACK_EVENT]: helpFeedbackEventSchema,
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
