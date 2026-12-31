import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, gte, isNotNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { countUsersByPlan } from '@shared/plans';
import { db } from '../db';
import { appEvents } from '@shared/schemas/analytics';
import { users } from '@shared/schemas/auth';
import { analysisReports } from '@shared/schemas/reports';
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
  COHORT_WEEKS,
  RETURN_EXACT_FROM,
  getAccounts,
  getCohorts,
  getFeatureUse,
  getPlansView,
  isFeature,
} from '../services/accountInsights';
import { getAccountTimeline } from '../services/accountTimeline';
import { getFunnel, getSources } from '../services/adminFunnel';
import { userScope, whoOf } from '../services/realUsers';
import { visitorOf } from '../services/visitor';
import { isBrowserEvent, pickEventData } from '@shared/analyticsEvents';
import { checkHelpEventData } from '@shared/helpEvents';
import { pickUtm } from '@shared/utm';
import { recordedAddress, recordedPath } from '@shared/pageAddress';
import { redactSecretPathsDeep } from '@shared/redactSecretPath';
import { getClientIpKey } from '../utils/clientIpKey';
import { errorKind } from '../utils/logSafeError';

const router = Router();

/** The window of the funnel and of the sources, in days. */
const FUNNEL_DAYS = 30;
const MCP_TOOL_DAYS = 30;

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
  '/api/admin/analytics/overview',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const scope = await userScope(whoOf(req.query.who));
      const account = scope.account(sql`${users.id}`);
      const scan = scope.scan({
        userId: sql`${analysisReports.userId}`,
        createdAt: sql`${analysisReports.createdAt}`,
      });
      const [
        totalUsersRow,
        totalReportsRow,
        reportsTodayRow,
        reportsWeekRow,
        reportsMonthRow,
        signupsTodayRow,
        signupsWeekRow,
        signupsMonthRow,
        activeTodayRow,
        activeWeekRow,
        planRows,
        topDomainRows,
        authMethodRows,
        scanResultRow,
        usersYesterdayRow,
        reportsYesterdayRow,
      ] = await Promise.all([
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(account),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(scan),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(and(scan, sql`${analysisReports.createdAt} >= date_trunc('day', now())`)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(and(scan, sql`${analysisReports.createdAt} >= now() - interval '7 days'`)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(and(scan, sql`${analysisReports.createdAt} >= now() - interval '30 days'`)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(and(account, sql`${users.createdAt} >= date_trunc('day', now())`)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(and(account, sql`${users.createdAt} >= now() - interval '7 days'`)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(and(account, sql`${users.createdAt} >= now() - interval '30 days'`)),
        db
          .select({ count: sql<number>`count(distinct ${appEvents.userId})::int` })
          .from(appEvents)
          .where(
            and(
              isNotNull(appEvents.userId),
              scope.account(sql`${appEvents.userId}`),
              sql`${appEvents.createdAt} >= date_trunc('day', now())`,
            ),
          ),
        db
          .select({ count: sql<number>`count(distinct ${appEvents.userId})::int` })
          .from(appEvents)
          .where(
            and(
              isNotNull(appEvents.userId),
              scope.account(sql`${appEvents.userId}`),
              sql`${appEvents.createdAt} >= now() - interval '7 days'`,
            ),
          ),
        db
          .select({ plan: users.plan, count: sql<number>`count(*)::int` })
          .from(users)
          .where(account)
          .groupBy(users.plan),
        db
          .select({
            domain: sql<string>`split_part(regexp_replace(${analysisReports.url}, '^https?://', ''), '/', 1)`,
            count: sql<number>`count(*)::int`,
          })
          .from(analysisReports)
          .where(scan)
          .groupBy(
            sql`split_part(regexp_replace(${analysisReports.url}, '^https?://', ''), '/', 1)`,
          )
          .orderBy(sql`count(*) desc`)
          .limit(10),
        db
          .select({
            method: sql<string>`case when ${users.googleId} is not null then 'google' else 'password' end`,
            count: sql<number>`count(*)::int`,
          })
          .from(users)
          .where(account)
          .groupBy(sql`case when ${users.googleId} is not null then 'google' else 'password' end`),
        db
          .select({
            complete: sql<number>`count(*) filter (where ${analysisReports.status} = 'complete')::int`,
            failed: sql<number>`count(*) filter (where ${analysisReports.status} = 'failed')::int`,
          })
          .from(analysisReports)
          .where(and(sql`${analysisReports.createdAt} >= now() - interval '30 days'`, scan)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(
            and(
              account,
              gte(users.createdAt, sql`date_trunc('day', now()) - interval '1 day'`),
              lt(users.createdAt, sql`date_trunc('day', now())`),
            ),
          ),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(
            and(
              scan,
              gte(analysisReports.createdAt, sql`date_trunc('day', now()) - interval '1 day'`),
              lt(analysisReports.createdAt, sql`date_trunc('day', now())`),
            ),
          ),
      ]);

      const planDistribution = countUsersByPlan(planRows);

      const authMethodSplit = { google: 0, password: 0 };
      for (const row of authMethodRows) {
        if (row.method === 'google') authMethodSplit.google = row.count;
        if (row.method === 'password') authMethodSplit.password = row.count;
      }

      const { complete = 0, failed = 0 } = scanResultRow[0] ?? {};
      const finished = complete + failed;

      return res.json({
        totalUsers: totalUsersRow[0]?.count || 0,
        totalReports: totalReportsRow[0]?.count || 0,
        reportsToday: reportsTodayRow[0]?.count || 0,
        reportsThisWeek: reportsWeekRow[0]?.count || 0,
        reportsThisMonth: reportsMonthRow[0]?.count || 0,
        signupsToday: signupsTodayRow[0]?.count || 0,
        signupsThisWeek: signupsWeekRow[0]?.count || 0,
        signupsThisMonth: signupsMonthRow[0]?.count || 0,
        activeUsersToday: activeTodayRow[0]?.count || 0,
        activeUsersThisWeek: activeWeekRow[0]?.count || 0,
        usersDailyChange: (signupsTodayRow[0]?.count || 0) - (usersYesterdayRow[0]?.count || 0),
        reportsDailyChange: (reportsTodayRow[0]?.count || 0) - (reportsYesterdayRow[0]?.count || 0),
        planDistribution,
        topDomains: topDomainRows,
        authMethodSplit,
        scanSuccessRate: finished > 0 ? Number(((complete / finished) * 100).toFixed(1)) : null,
      });
    } catch (error) {
      console.error('Error fetching analytics overview:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics overview' });
    }
  },
);

router.get(
  '/api/admin/analytics/timeseries',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const metric = typeof req.query.metric === 'string' ? req.query.metric : 'signups';
      const period = typeof req.query.period === 'string' ? req.query.period : 'day';
      const days = Math.min(parseInt(String(req.query.days || '30'), 10) || 30, 365);

      if (!['signups', 'reports', 'active_users'].includes(metric))
        return res.status(400).json({ message: 'Invalid metric' });
      if (!['day', 'week', 'month'].includes(period))
        return res.status(400).json({ message: 'Invalid period' });

      const scope = await userScope(whoOf(req.query.who));
      const bucket = period === 'week' ? 'week' : period === 'month' ? 'month' : 'day';
      // Each bucket value is a new bind parameter, so Postgres cannot match a
      // repeated date_trunc() in GROUP BY to the one in SELECT. Group and sort
      // by the first output column, the 'YYYY-MM-DD' text, instead.

      let query;
      if (metric === 'signups') {
        query = db.execute(sql`
        select date_trunc(${bucket}, created_at)::date::text as date, count(*)::int as value
        from users
        where created_at >= now() - (${days} || ' days')::interval and ${scope.account(sql`id`)}
        group by 1
        order by 1
      `);
      } else if (metric === 'reports') {
        query = db.execute(sql`
        select date_trunc(${bucket}, created_at)::date::text as date, count(*)::int as value
        from analysis_reports r
        where created_at >= now() - (${days} || ' days')::interval
          and ${scope.scan({ userId: sql`r.user_id`, createdAt: sql`r.created_at` })}
        group by 1
        order by 1
      `);
      } else {
        query = db.execute(sql`
        select date_trunc(${bucket}, created_at)::date::text as date, count(distinct user_id)::int as value
        from app_events
        where created_at >= now() - (${days} || ' days')::interval
          and user_id is not null and ${scope.account(sql`user_id`)}
        group by 1
        order by 1
      `);
      }

      const rows = await query;
      return res.json((rows as any).rows || []);
    } catch (error) {
      console.error('Error fetching analytics timeseries:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics timeseries' });
    }
  },
);

router.get(
  '/api/admin/analytics/funnel',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
      return res.json(await getFunnel(FUNNEL_DAYS));
    } catch (error) {
      console.error('Error fetching analytics funnel:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics funnel' });
    }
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

/** The numbers of accounts, each for one card of the admin page. */
const ACCOUNT_NUMBERS: Record<string, () => Promise<unknown>> = {
  cohorts: async () => ({ exactFrom: RETURN_EXACT_FROM, rows: await getCohorts(COHORT_WEEKS) }),
  features: getFeatureUse,
  plans: getPlansView,
  sources: () => getSources(FUNNEL_DAYS),
};

for (const [name, read] of Object.entries(ACCOUNT_NUMBERS)) {
  router.get(
    `/api/admin/analytics/${name}`,
    authenticateToken as any,
    requireAdmin as any,
    async (_req, res: Response) => {
      try {
        return res.json(await read());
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
    if (!filter.success) return res.status(400).json({ message: 'Invalid filter' });
    try {
      return res.json(await getAccounts(filter.data));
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
    try {
      const scope = await userScope(whoOf(req.query.who));
      const rows = await db.execute(sql`
      select u.id, u.email, u.plan,
             u.created_at as "signupDate",
             coalesce(ar.total, 0)::int as "totalScans",
             ae.last_active as "lastActive"
      from users u
      -- Aggregate each table on its own. Joining both to the user gave
      -- scans x events rows: wrong counts and a 30 s timeout.
      left join (
        select user_id, count(*) as total from analysis_reports
        where user_id is not null group by user_id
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
    try {
      const limit = Math.min(Math.max(parseInt(String(req.query.limit || '50'), 10) || 50, 1), 100);
      const scope = await userScope(whoOf(req.query.who));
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
        ar.created_at as "createdAt"
      from analysis_reports ar
      left join users u on u.id = ar.user_id
      -- An old report has the second name.
      cross join lateral (
        select coalesce(ar.final_scores->'overall', ar.final_scores->'overall_score') as value
      ) score
      where ${scope.scan({ userId: sql`ar.user_id`, createdAt: sql`ar.created_at` })}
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

router.get(
  '/api/admin/analytics/mcp-tools',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
      return res.json({ days: MCP_TOOL_DAYS, tools: await getMcpToolInsights(MCP_TOOL_DAYS) });
    } catch (error) {
      console.error('Error fetching MCP tool analytics:', error);
      return res.status(500).json({ message: 'Failed to fetch MCP tool analytics' });
    }
  },
);

// The errors of browsers (POST /api/client-errors) and of the server, grouped by type.
router.get(
  '/api/admin/analytics/client-errors',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const days = Math.min(Math.max(parseInt(String(req.query.days || '7'), 10) || 7, 1), 90);
      const errors = await getErrorInsights(days);
      return res.json({ days, errors });
    } catch (error) {
      console.error('Error fetching errors:', error);
      return res.status(500).json({ message: 'Failed to fetch errors' });
    }
  },
);

export default router;
