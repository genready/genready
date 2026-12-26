/**
 * The API reference of a self-hosted copy. It has no plans, no credits to buy
 * and no agency features, so the routes and the sentences about them go. A text
 * that makes no sense without such a sentence has its own text in COPY_TEXTS.
 */
import { withoutPlanSentences } from '@shared/planSentences';
import { PLANS } from '@shared/plans';
import { SOURCE_CODE_URL } from '@shared/selfHost';

const AGENCY_ROUTE = /^\/api\/v1\/clients(\/|$)/;
const PAGES = PLANS.selfhost.siteAnalysisPageCap.toLocaleString('en-US');

const field = (schema: string, name: string) => [
  'components',
  'schemas',
  schema,
  'properties',
  name,
  'description',
];
const operation = (path: string, method: string, ...rest: string[]) => [
  'paths',
  path,
  method,
  ...rest,
];
const errorExample = (status: string) => [
  'responses',
  status,
  'content',
  'application/json',
  'schema',
  'example',
  'error',
];
const SITE_ANALYSIS = '/api/v1/domains/{id}/site-analyses';
const AI_BOTS = '/api/v1/domains/{id}/ai-bots';
const NO_CREDITS_HEADER = 'This server does not send it, because it has no monthly limit.';
const creditHeaders = ['200', '202'].flatMap((status) =>
  ['X-Credits-Limit', 'X-Credits-Remaining'].map((name): CopyText => [
    operation('/api/v1/analyze', 'post', 'responses', status, 'headers', name, 'description'),
    NO_CREDITS_HEADER,
  ]),
);

type CopyText = readonly [place: readonly string[], value: string];

/** The place of a text in the document, and the text that a copy has there. */
export const COPY_TEXTS: readonly CopyText[] = [
  [
    ['info', 'description'],
    `Analyze websites for AI readiness: content quality, crawlability, and overall AI search optimization.

GenReady helps you understand how well your content performs in AI-powered search engines like
ChatGPT, Perplexity, and Google AI Overviews.

This is the API of a self-hosted copy. Every answer is complete, and there is no monthly limit on
calls. See \`GET /api/v1/usage\` for the number of calls this month.`,
  ],
  [['info', 'contact', 'name'], 'GenReady on GitHub'],
  [['info', 'contact', 'url'], SOURCE_CODE_URL],
  [
    field('Report', 'fixChecklist'),
    'Prioritized fix items (severity, category, metric, problem, fix) derived from the report.',
  ],
  [
    field('Report', 'locked'),
    'Always empty on this server, because every section is in the answer.',
  ],
  [
    field('Report', 'aiView'),
    'How AI sees the page: the screenshot, the markdown, and the JavaScript gap. Present on full-scope reports.',
  ],
  [
    field('UsageData', 'reports'),
    'Scans from the browser this month. `limit` and `remaining` are null, because there is no monthly limit.',
  ],
  [
    field('UsageData', 'apiCredits'),
    'Calls of `POST /api/v1/analyze` this month. Every call counts once, whatever its scope, and a site analysis does not count. `limit` and `remaining` are null, because there is no monthly limit.',
  ],
  [field('Domain', 'client'), 'Always null on this server, because it has no clients.'],
  [
    field('AiBotVisits', 'paused'),
    'True when the site is paused. GenReady then loads no new visits for it.',
  ],
  [
    field('VisibilityList', 'briefsLeft'),
    'Always null on this server, because it has no monthly limit for plans.',
  ],
  [['components', 'schemas', 'VisibilityList', 'properties', 'briefsLeft', 'type'], 'null'],
  [
    operation('/api/v1/domains/{id}/visibility/plans', 'post', 'responses', '409', 'description'),
    'The place has a plan (`BRIEF_EXISTS`), a plan is being written (`BRIEF_IN_PROGRESS`), or the site is paused',
  ],
  ...creditHeaders,
  [operation('/api/v1/usage', 'get', 'summary'), 'Usage of the current month'],
  [
    operation('/api/v1/usage', 'get', 'description'),
    'Returns the number of API calls in the current month. This server has no monthly limit.',
  ],
  [
    operation(SITE_ANALYSIS, 'post', 'description'),
    `Starts a site analysis of a verified domain. It discovers pages, curates them automatically (homepage first, then the highest-impact pages, utility pages last) and scans them without another call.

There is no limit on the number of analyses. One analysis scans up to ${PAGES} pages, or fewer with \`curation.maxPages\`. Requires the \`site:analyze\` scope, which is off by default. Subscribe to \`finding.regressed\` or poll \`GET /api/v1/site-analyses/{id}/fix-plan\` for results.`,
  ],
  [operation(SITE_ANALYSIS, 'post', 'responses', '429', 'description'), 'Rate limit exceeded'],
  [operation(SITE_ANALYSIS, 'post', ...errorExample('429'), 'code'), 'RATE_LIMITED'],
  [
    operation(SITE_ANALYSIS, 'post', ...errorExample('429'), 'message'),
    'Too many requests. Please slow down.',
  ],
  [
    operation(AI_BOTS, 'get', 'responses', '403', 'description'),
    'The API key lacks the `domain:read` scope (`FORBIDDEN`)',
  ],
  [operation(AI_BOTS, 'get', ...errorExample('403'), 'code'), 'FORBIDDEN'],
  [
    operation(AI_BOTS, 'get', ...errorExample('403'), 'message'),
    'API key does not have the required scope: domain:read',
  ],
];

function withTextAt(value: unknown, [key, ...rest]: readonly string[], text: string): unknown {
  if (key === undefined) return text;
  if (value === null || typeof value !== 'object' || !(key in value)) return value;
  const entry = (value as Record<string, unknown>)[key];
  return { ...value, [key]: withTextAt(entry, rest, text) };
}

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

interface ApiDocument {
  paths?: object;
  tags?: { name: string }[];
  info: { contact?: { name?: string; url?: string; email?: string } };
}

export function selfHostSpec<T extends ApiDocument>(doc: T): T {
  const { name, url } = doc.info.contact ?? {};
  const own = {
    ...doc,
    // Our support address is for the cloud.
    info: { ...doc.info, contact: { name, url } },
    paths: Object.fromEntries(
      Object.entries(doc.paths ?? {}).filter(([route]) => !AGENCY_ROUTE.test(route)),
    ),
    tags: doc.tags
      ?.filter((tag) => tag.name !== 'Clients')
      .map((tag) =>
        tag.name === 'Usage' ? { ...tag, description: 'Usage of the current month' } : tag,
      ),
  };
  const texts = COPY_TEXTS.reduce<unknown>(
    (all, [place, text]) => withTextAt(all, place, text),
    own,
  );
  return withoutPlanTexts(texts) as T;
}
