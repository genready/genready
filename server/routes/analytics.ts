import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { and, eq, gte, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { PLAN_NAMES, countUsersByPlan, isPaidPlan } from '@shared/plans';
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
import { getClientIp, handleRateLimitViolation } from '../middleware/securityMiddleware';
import { getClientErrorInsights, getHelpInsights, trackEvent } from '../services/analyticsService';
import {
  HELP_FEEDBACK_EVENT,
  HELP_SEARCH_CLICK_EVENT,
  HELP_SEARCH_EVENT,
  checkHelpEventData,
} from '@shared/helpEvents';
import { pickUtm } from '@shared/utm';
import { recordedAddress } from '@shared/pageAddress';
import { redactSecretPathsDeep } from '@shared/redactSecretPath';
import { getClientIpKey } from '../utils/clientIpKey';

const router = Router();

const ALLOWED_EVENTS = new Set([
  'page_view',
  'report_viewed',
  'pricing_viewed',
  'scan_started',
  'scan_completed',
  'signup_completed',
  'report_shared',
  'plan_viewed',
  'recommendation_clicked',
  'search_console_upgrade_prompt_seen',
  'ai_visibility_upgrade_prompt_seen',
  'ai_snapshot_offer_shown',
  'ai_bots_upgrade_prompt_seen',
  'ai_bots_refused_shown',
  'ai_bots_block_marked_intentional',
  'urgency_panel_shown',
  'urgency_panel_clicked',
  HELP_SEARCH_EVENT,
  HELP_SEARCH_CLICK_EVENT,
  HELP_FEEDBACK_EVENT,
]);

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

// The beacon is anonymous and rows stay 12 months, so free-form data is kept
// only up to 2 KB (security audit run-3). Real events send a URL or a path.
const MAX_EVENT_DATA_BYTES = 2048;
const capEventData = (data: unknown): unknown => {
  if (typeof data !== 'object' || data === null) return data;
  return Buffer.byteLength(JSON.stringify(data)) > MAX_EVENT_DATA_BYTES ? {} : data;
};

router.post(
  '/api/events',
  optionalAuthenticateToken as any,
  eventsLimiter,
  async (req, res: Response) => {
    const authReq = req as AuthenticatedRequest;
    const event = typeof req.body?.event === 'string' ? req.body.event.trim() : '';
    const data = req.body?.data;

    if (!event || !ALLOWED_EVENTS.has(event)) {
      return res.status(400).json({ message: 'Invalid event type' });
    }

    // Help events feed an admin report, so their data is schema-checked and
    // the search text redacted; every other event keeps its free-form data.
    const helpCheck = checkHelpEventData(event, data);
    if (helpCheck.kind === 'invalid') {
      return res.status(400).json({ message: 'Invalid event data' });
    }
    // A page path or URL in the data can hold the token of an invite link.
    const eventData = redactSecretPathsDeep(
      helpCheck.kind === 'valid' ? helpCheck.data : capEventData(data),
    );
    const stored: Record<string, unknown> =
      typeof eventData === 'object' && eventData ? { ...eventData } : {};

    const userAgent = req.headers['user-agent'];
    // The beacon sends the tags of the page address in the body. The query
    // string is still read for direct callers.
    const utm = { ...pickUtm(req.query), ...pickUtm(req.body?.utm) };

    trackEvent({
      userId: authReq.account?.actorId,
      eventType: event,
      eventData: {
        ...stored,
        // The page before this one: its address can hold a token too.
        ...(typeof stored.referrer === 'string'
          ? { referrer: recordedAddress(stored.referrer, req.headers.host ?? '') }
          : {}),
        ...(Object.keys(utm).length ? { utm } : {}),
      },
      ipAddress: getClientIp(req),
      userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
    }).catch(() => {});

    return res.status(202).json({ accepted: true });
  },
);

router.get(
  '/api/admin/analytics/overview',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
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
        scansCompletedRow,
        scansStartedRow,
        usersYesterdayRow,
        reportsYesterdayRow,
      ] = await Promise.all([
        db.select({ count: sql<number>`count(*)::int` }).from(users),
        db.select({ count: sql<number>`count(*)::int` }).from(analysisReports),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(sql`${analysisReports.createdAt} >= date_trunc('day', now())`),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(sql`${analysisReports.createdAt} >= now() - interval '7 days'`),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(sql`${analysisReports.createdAt} >= now() - interval '30 days'`),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(sql`${users.createdAt} >= date_trunc('day', now())`),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(sql`${users.createdAt} >= now() - interval '7 days'`),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(sql`${users.createdAt} >= now() - interval '30 days'`),
        db
          .select({ count: sql<number>`count(distinct ${appEvents.userId})::int` })
          .from(appEvents)
          .where(
            and(
              isNotNull(appEvents.userId),
              sql`${appEvents.createdAt} >= date_trunc('day', now())`,
            ),
          ),
        db
          .select({ count: sql<number>`count(distinct ${appEvents.userId})::int` })
          .from(appEvents)
          .where(
            and(
              isNotNull(appEvents.userId),
              sql`${appEvents.createdAt} >= now() - interval '7 days'`,
            ),
          ),
        db
          .select({ plan: users.plan, count: sql<number>`count(*)::int` })
          .from(users)
          .groupBy(users.plan),
        db
          .select({
            domain: sql<string>`split_part(regexp_replace(${analysisReports.url}, '^https?://', ''), '/', 1)`,
            count: sql<number>`count(*)::int`,
          })
          .from(analysisReports)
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
          .groupBy(sql`case when ${users.googleId} is not null then 'google' else 'password' end`),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(appEvents)
          .where(eq(appEvents.eventType, 'scan_completed')),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(appEvents)
          .where(eq(appEvents.eventType, 'scan_started')),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(users)
          .where(
            and(
              gte(users.createdAt, sql`date_trunc('day', now()) - interval '1 day'`),
              lt(users.createdAt, sql`date_trunc('day', now())`),
            ),
          ),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(analysisReports)
          .where(
            and(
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

      const scanStarted = scansStartedRow[0]?.count || 0;
      const scanCompleted = scansCompletedRow[0]?.count || 0;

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
        scanSuccessRate:
          scanStarted > 0 ? Number(((scanCompleted / scanStarted) * 100).toFixed(2)) : 0,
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

      const bucket = period === 'week' ? 'week' : period === 'month' ? 'month' : 'day';
      // Each bucket value is a new bind parameter, so Postgres cannot match a
      // repeated date_trunc() in GROUP BY to the one in SELECT. Group and sort
      // by the first output column, the 'YYYY-MM-DD' text, instead.

      let query;
      if (metric === 'signups') {
        query = db.execute(sql`
        select date_trunc(${bucket}, created_at)::date::text as date, count(*)::int as value
        from users
        where created_at >= now() - (${days} || ' days')::interval
        group by 1
        order by 1
      `);
      } else if (metric === 'reports') {
        query = db.execute(sql`
        select date_trunc(${bucket}, created_at)::date::text as date, count(*)::int as value
        from analysis_reports
        where created_at >= now() - (${days} || ' days')::interval
        group by 1
        order by 1
      `);
      } else {
        query = db.execute(sql`
        select date_trunc(${bucket}, created_at)::date::text as date, count(distinct user_id)::int as value
        from app_events
        where created_at >= now() - (${days} || ' days')::interval
          and user_id is not null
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
      const [visitorsRow, signupsRow, firstScanRow, repeatScanRow, paidUsersRow] =
        await Promise.all([
          db
            .select({
              count: sql<number>`count(distinct coalesce(${appEvents.sessionId}, ${appEvents.userId}::text))::int`,
            })
            .from(appEvents),
          db.select({ count: sql<number>`count(*)::int` }).from(users),
          db
            .select({ count: sql<number>`count(distinct ${analysisReports.userId})::int` })
            .from(analysisReports)
            .where(isNotNull(analysisReports.userId)),
          db.execute(
            sql`select count(*)::int as count from (select user_id from analysis_reports where user_id is not null group by user_id having count(*) >= 2) t`,
          ),
          db
            .select({ count: sql<number>`count(*)::int` })
            .from(users)
            .where(inArray(users.plan, PLAN_NAMES.filter(isPaidPlan))),
        ]);

      return res.json({
        visitors: visitorsRow[0]?.count || 0,
        signups: signupsRow[0]?.count || 0,
        firstScan: firstScanRow[0]?.count || 0,
        repeatScan: Number((repeatScanRow as any).rows?.[0]?.count ?? 0),
        paidUsers: paidUsersRow[0]?.count || 0,
      });
    } catch (error) {
      console.error('Error fetching analytics funnel:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics funnel' });
    }
  },
);

router.get(
  '/api/admin/analytics/retention',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const cohortWeeks = Math.min(parseInt(String(req.query.cohortWeeks || '8'), 10) || 8, 26);
      const retention = await db.execute(sql`
      with signup_cohorts as (
        select u.id as user_id, date_trunc('week', u.created_at)::date as cohort_week
        from users u
        where u.created_at >= now() - (${cohortWeeks} || ' weeks')::interval
      ),
      activity as (
        select e.user_id, date_trunc('week', e.created_at)::date as active_week
        from app_events e
        where e.user_id is not null
      )
      select
        sc.cohort_week::text as cohort_week,
        extract(week from age(a.active_week, sc.cohort_week))::int as week_number,
        count(distinct sc.user_id)::int as cohort_size,
        count(distinct a.user_id)::int as retained_users
      from signup_cohorts sc
      left join activity a on a.user_id = sc.user_id
       and a.active_week >= sc.cohort_week
       and a.active_week < sc.cohort_week + interval '12 weeks'
      group by sc.cohort_week, week_number
      order by sc.cohort_week, week_number
    `);

      const rows = (retention as any).rows || [];
      const result: Record<string, any> = {};
      for (const row of rows) {
        if (!result[row.cohort_week])
          result[row.cohort_week] = {
            cohortWeek: row.cohort_week,
            cohortSize: row.cohort_size,
            retention: {},
          };
        if (row.week_number !== null && row.week_number >= 1) {
          result[row.cohort_week].retention[`week${row.week_number}`] =
            row.cohort_size > 0
              ? Number(((row.retained_users / row.cohort_size) * 100).toFixed(2))
              : 0;
        }
      }

      return res.json(Object.values(result));
    } catch (error) {
      console.error('Error fetching analytics retention:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics retention' });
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

router.get(
  '/api/admin/analytics/referrers',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
      const rows = await db.execute(sql`
      with sources as (
        select nullif(trim(event_data->>'referer'), '') as source
        from app_events
        where event_type = 'api_request'
          and nullif(trim(event_data->>'referer'), '') is not null
          and event_data->>'referer' not like '%genready.ai%'
          and event_data->>'referer' not like '%127.0.0.1%'
          and event_data->>'referer' not like '%localhost%'
        union all
        select 'utm:' || nullif(trim(event_data->'utm'->>'utm_source'), '') as source
        from app_events
        where nullif(trim(event_data->'utm'->>'utm_source'), '') is not null
      )
      select source, count(*)::int as count
      from sources
      where source is not null
      group by source
      order by count desc
      limit 20
    `);
      return res.json((rows as any).rows || []);
    } catch (error) {
      console.error('Error fetching analytics referrers:', error);
      return res.status(500).json({ message: 'Failed to fetch analytics referrers' });
    }
  },
);

router.get(
  '/api/admin/analytics/power-users',
  authenticateToken as any,
  requireAdmin as any,
  async (_req, res: Response) => {
    try {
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

// Browser errors reported through POST /api/client-errors, grouped by message.
router.get(
  '/api/admin/analytics/client-errors',
  authenticateToken as any,
  requireAdmin as any,
  async (req, res: Response) => {
    try {
      const days = Math.min(Math.max(parseInt(String(req.query.days || '7'), 10) || 7, 1), 90);
      const errors = await getClientErrorInsights(days);
      return res.json({ days, errors });
    } catch (error) {
      console.error('Error fetching client errors:', error);
      return res.status(500).json({ message: 'Failed to fetch client errors' });
    }
  },
);

export default router;
