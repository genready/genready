/**
 * The API reference of a self-hosted copy. It has no plans, no credits to buy
 * and no agency features, so the routes and the sentences about them go.
 */
import { withoutPlanSentences } from '@shared/planSentences';

const AGENCY_ROUTE = /^\/api\/v1\/clients(\/|$)/;

function withoutPlanTexts(value: unknown): unknown {
  if (typeof value === 'string') return withoutPlanSentences(value);
  if (Array.isArray(value)) return value.map(withoutPlanTexts);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      // Payment required: it cannot happen here.
      .filter(([key]) => key !== '402')
      .map(([key, entry]) => [key, withoutPlanTexts(entry)]),
  );
}

export function selfHostSpec<T extends { paths?: object; tags?: { name: string }[] }>(doc: T): T {
  const own = {
    ...doc,
    paths: Object.fromEntries(
      Object.entries(doc.paths ?? {}).filter(([route]) => !AGENCY_ROUTE.test(route)),
    ),
    tags: doc.tags?.filter(({ name }) => name !== 'Clients'),
  };
  return withoutPlanTexts(own) as T;
}
