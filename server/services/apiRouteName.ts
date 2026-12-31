/** Every fixed word in an address of /api/v1. A test compares the list with the routes. */
const ROUTE_WORDS = new Set([
  'accounts',
  'ai-bots',
  'analyze',
  'artifacts',
  'cancel',
  'clients',
  'daily',
  'deliveries',
  'domains',
  'findings',
  'fix-plan',
  'jsonld',
  'list',
  'live-check',
  'llms_txt',
  'merge',
  'ping',
  'plans',
  'report',
  'reports',
  'robots_txt',
  'scans',
  'site-analyses',
  'status',
  'test',
  'usage',
  'verify',
  'visibility',
  'webhooks',
  'wp',
]);

/**
 * The route of a stored API call, such as `/reports/:id`. The log keeps the
 * address as the caller wrote it, also a wrong one with a website or a text in it.
 */
export function apiRouteName(endpoint: string): string {
  return endpoint
    .split('/')
    .map((part) => (part === '' || ROUTE_WORDS.has(part) ? part : ':id'))
    .join('/');
}
