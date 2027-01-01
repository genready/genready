import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db';
import {
  authenticateToken,
  optionalAuthenticateToken,
  requireAdmin,
  type AuthenticatedRequest,
} from '../auth';
import { handleRateLimitViolation } from '../middleware/securityMiddleware';
import {
  getErrorInsights,
  getHelpInsights,
  getMcpToolInsights,
  trackEvent,
} from '../services/analyticsService';
import {
  RETURN_EXACT_FROM,
  getAccounts,
  getCohorts,
  getFeatureUse,
  getPlansView,
  isFeature,
  scanChannel,
} from '../services/accountInsights';
import { getAccountTimeline } from '../services/accountTimeline';
import { getFunnel, getSources } from '../services/adminFunnel';
import { getOverview } from '../services/adminOverview';
import { userScope, whoOf, type Who } from '../services/realUsers';
import { visitorOf } from '../services/visitor';
import { isOrigin, type Origin } from '@shared/accountOrigins';
import { isSourceKind, type SourceKind } from '@shared/trafficSources';
import { isBrowserEvent, pickEventData } from '@shared/analyticsEvents';
import { checkHelpEventData } from '@shared/helpEvents';
import { pickUtm } from '@shared/utm';
import { recordedAddress, recordedPath } from '@shared/pageAddress';
import { redactSecretPathsDeep } from '@shared/redactSecretPath';
import { inPeriod, periodOf, type Period } from '../utils/analyticsPeriod';
import { getClientIpKey } from '../utils/clientIpKey';
import { errorKind } from '../utils/logSafeError';

const router = Router();

const eventsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => getClientIpKey(req),
  handler: async (req, res) => {
    await handleRateLimitViolation(req);
    res.status(429).json({ message: 'Too many events. Please slow down.' });
  },
});

router.post(
  '/api/events',
  optionalAuthenticateToken as any,
  eventsLimiter,
  async (req, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const event = typeof req.body?.event === 'string' ? req.body.event.trim() : '';
    const data = req.body?.data;

    if (!isBrowserEvent(event)) {
      return res.status(400).json({ message: 'Invalid event type' });
    }

    // Help events feed an admin report, so their data is schema-checked and
    // the search text redacted. Of every other event only the fields of the
    // catalog stay: the beacon is anonymous and rows stay 12 months.
    const helpCheck = checkHelpEventData(event, data);
    if (helpCheck.kind === 'invalid') {
      return res.status(400).json({ message: 'Invalid event data' });
    }
    // A page path or URL in the data can hold the token of an invite link.
    const stored = redactSecretPathsDeep(
      helpCheck.kind === 'valid' ? helpCheck.data : pickEventData(event, data),
    ) as Record<string, unknown>;

    // The beacon sends the tags of the page address in the body. The query
    // string is still read for direct callers.
    const utm = { ...pickUtm(req.query), ...pickUtm(req.body?.utm) };

    trackEvent({
      userId: authReq.account?.actorId,
      eventType: event,
      eventData: {
        ...stored,
        // The browser sends the route already. This is for a request made by hand.
        ...(typeof stored.path === 'string' ? { path: recordedPath(stored.path) } : {}),
        // The page before this one: its address can hold a token too.
        ...(typeof stored.referrer === 'string'
          ? { referrer: recordedAddress(stored.referrer, req.headers.host ?? '') }
          : {}),
        ...(Object.keys(utm).length ? { utm } : {}),
      },
      ...visitorOf(req),
    }).catch(() => {});

    return res.status(202).json({ accepted: true });
  },
);

router.get(
  '/api/admin/analytics/top-pages',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
      const rows = await db.execute(sql`
      select event_data->>'path' as path,
             count(*)::int as views,
             count(distinct coalesce(user_id::text, session_id))::int as "uniqueUsers"
      from app_events
      where event_type = 'api_request' and event_data->>'path' is not null
      group by event_data->>'path'
      order by views desc
      limit 20
    `);
      return res.json((rows as any).rows || []);
    } catch (error) {
      console.error('Error fetching analytics top pages:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics top pages' });
    }
  },
);

/** What the admin page chooses above its numbers. */
interface Choice {
  /** shared/analyticsPeriod.ts */
  period: Period;
  who: Who;
  /** Only the accounts that started there. */
  origin: Origin | null;
  /** Only the visitors that came from there. */
  source: SourceKind | null;
}

/** Null when the query is not valid. */
function choiceOf(query: Request['query']): Choice | null {
  const period = periodOf(query);
  const { origin = null, source = null } = query;
  if (!period || (origin !== null && !isOrigin(origin))) return null;
  if (source !== null && !isSourceKind(source)) return null;
  return { period, who: whoOf(query.who), origin, source };
}

/** The numbers of a period, each for one part of the admin page. */
const NUMBERS: Record<string, (choice: Choice) => Promise<unknown>> = {
  overview: ({ period, who, origin }) => getOverview(period, who, origin),
  funnel: ({ period, source }) => getFunnel(period, source),
  sources: ({ period, source }) => getSources(period, source),
  cohorts: async ({ period, origin }) => ({
    exactFrom: RETURN_EXACT_FROM,
    ...(await getCohorts(period, origin)),
  }),
  features: ({ period, origin }) => getFeatureUse(period, origin),
  plans: ({ period, origin }) => getPlansView(period, origin),
  'mcp-tools': async ({ period, origin }) => ({ tools: await getMcpToolInsights(period, origin) }),
  // The errors of browsers (POST /api/client-errors) and of the server, grouped by type.
  'client-errors': async ({ period }) => ({ errors: await getErrorInsights(period) }),
};

for (const [name, read] of Object.entries(NUMBERS)) {
  router.get(
    `/api/admin/analytics/${name}`,
    authenticateToken as any,
    requireAdmin as any,
    async (req, res: Response) => {
      const choice = choiceOf(req.query);
      if (!choice) return res.status(400).json({ message: 'Invalid period or source' });
      try {
        return res.json(await read(choice));
      } catch (error) {
        console.error(`Error fetching analytics ${name}: ${errorKind(error)}`);
        return res.status(500).json({ message: `Failed to fetch analytics ${name}` });
      }
    },
  );
}

const accountFilterSchema = z.object({
  week: z.string().date().optional(),
  activated: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  feature: z.string().refine(isFeature).optional(),
});

router.get(
  '/api/admin/analytics/accounts',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    const filter = accountFilterSchema.safeParse(req.query);
    const choice = choiceOf(req.query);
    if (!filter.success || !choice) return res.status(400).json({ message: 'Invalid filter' });
    try {
      return res.json(await getAccounts(filter.data, choice.period, choice.origin));
    } catch (error) {
      console.error(`Error fetching analytics accounts: ${errorKind(error)}`);
      return res.status(500).json({ message: 'Failed to fetch analytics accounts' });
    }
  },
);

router.get(
  '/api/admin/analytics/accounts/:id/timeline',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ message: 'Invalid account ID' });
    try {
      return res.json({ items: await getAccountTimeline(id.data) });
    } catch (error) {
      console.error(`Error fetching the timeline of an account: ${errorKind(error)}`);
      return res.status(500).json({ message: 'Failed to fetch the timeline' });
    }
  },
);

router.get(
  '/api/admin/analytics/power-users',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    const choice = choiceOf(req.query);
    if (!choice) return res.status(400).json({ message: 'Invalid period or source' });
    const { period, who, origin } = choice;
    try {
      const scope = await userScope(who, origin);
      const rows = await db.execute(sql`
      select u.id, u.email, u.plan,
             u.created_at as "signupDate",
             ar.total::int as "totalScans",
             ae.last_active as "lastActive"
      from users u
      -- Aggregate each table on its own. Joining both to the user gave
      -- scans x events rows: wrong counts and a 30 s timeout.
      join (
        select user_id, count(*) as total from analysis_reports
        where user_id is not null and ${inPeriod(sql`created_at`, period)} group by user_id
      ) ar on ar.user_id = u.id
      left join (
        select user_id, max(created_at) as last_active from app_events
        where user_id is not null group by user_id
      ) ae on ae.user_id = u.id
      where ${scope.account(sql`u.id`)}
      order by "totalScans" desc
      limit 20
    `);
      return res.json((rows as any).rows || []);
    } catch (error) {
      console.error('Error fetching analytics power users:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics power users' });
    }
  },
);

router.get(
  '/api/admin/analytics/recent-reports',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    const choice = choiceOf(req.query);
    if (!choice) return res.status(400).json({ message: 'Invalid period or source' });
    const { period, who, origin } = choice;
    try {
      const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 100);
      const scope = await userScope(who, origin);
      const rows = await db.execute(sql`
      select
        ar.id,
        ar.url,
        ar.status,
        case when ar.status = 'complete' and jsonb_typeof(score.value) = 'number'
          then round(score.value::numeric)::int end as "overallScore",
        u.email as "userEmail",
        ar.user_id as "userId",
        ar.session_id as "sessionId",
        ${scanChannel(sql`ar`)} as channel,
        ar.created_at as "createdAt"
      from analysis_reports ar
      left join users u on u.id = ar.user_id
      -- An old report has the second name.
      cross join lateral (
        select coalesce(ar.final_scores->'overall', ar.final_scores->'overall_score') as value
      ) score
      where ${inPeriod(sql`ar.created_at`, period)}
        and ${scope.scan(sql`ar`)}
      order by ar.created_at desc
      limit ${limit}
    `);
      return res.json((rows as any).rows || []);
    } catch (error) {
      console.error('Error fetching recent reports:', error);
      return res.status(500).json({ message: 'Failed to fetch recent reports' });
    }
  },
);

// Help center insight: what people search for and cannot find, and which
// articles readers vote down. Zero-result searches are the writing backlog.
router.get(
  '/api/admin/analytics/help',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const days = Math.min(Math.max(parseInt(String(req.query.days || '30'), 10) || 30, 1), 365);
      const { searches, feedback } = await getHelpInsights(days);
      return res.json({ days, searches, feedback });
    } catch (error) {
      console.error('Error fetching help analytics:', error);
      return res.status(500).json({ message: 'Failed to fetch help analytics' });
    }
  },
);

export default router;
