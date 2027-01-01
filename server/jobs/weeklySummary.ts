import { and, eq, gte, sql } from 'drizzle-orm';
import { MIN_FOR_PERCENT, type ServerEvent } from '@shared/analyticsEvents';
import { appEvents } from '@shared/schemas/analytics';
import { db } from '../db';
import { isoDay, weekStart } from '../services/accountInsights';
import { trackEvent } from '../services/analyticsService';
import { sendOpsAlert } from '../services/opsAlert';
import { getWeekNumbers, type WeekNumbers } from '../services/weekNumbers';
import { errorKind } from '../utils/logSafeError';
import { ownAddress } from '../utils/ownAddress';

/**
 * One email each Monday to ALERT_EMAIL: the numbers of the last week next to
 * the week before. Only counts and one link, no name and no email address.
 */
const SENT_EVENT = 'weekly_summary_sent' satisfies ServerEvent;
const HOUR_MS = 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * HOUR_MS;
/** Monday 07:00 UTC. */
const DUE_AFTER_MS = 7 * HOUR_MS;

export interface WeeklySummaryDeps {
  numbers(weekStart: Date): Promise<WeekNumbers>;
  /** Rejects when the email did not go out. */
  send(subject: string, text: string): Promise<void>;
  wasSent(week: string): Promise<boolean>;
  markSent(week: string): Promise<void>;
}

/** Weeks that this process sent. If the row cannot be stored, the email still goes out once. */
const sentHere = new Set<string>();

const defaultDeps: WeeklySummaryDeps = {
  numbers: getWeekNumbers,
  send: async (subject, text) => {
    if (!(await sendOpsAlert(subject, text))) throw new Error('The email was not sent');
  },
  wasSent: async (week) => {
    if (sentHere.has(week)) return true;
    const rows = await db
      .select({ id: appEvents.id })
      .from(appEvents)
      .where(
        and(
          eq(appEvents.eventType, SENT_EVENT),
          gte(appEvents.createdAt, new Date(`${week}T00:00:00Z`)),
          eq(sql`${appEvents.eventData}->>'week'`, week),
        ),
      )
      .limit(1);
    return rows.length > 0;
  },
  markSent: async (week) => {
    sentHere.add(week);
    await trackEvent({ eventType: SENT_EVENT, eventData: { week } });
  },
};

function activation({ activated, newAccounts }: WeekNumbers): string {
  const percent =
    newAccounts >= MIN_FOR_PERCENT ? ` (${Math.round((activated / newAccounts) * 100)}%)` : '';
  return `${activated} of ${newAccounts}${percent}`;
}

const LINES: [label: string, value: (numbers: WeekNumbers) => number | string][] = [
  ['Visitors', (n) => n.visitors ?? 'not known'],
  ['Visitors who scanned', (n) => n.scanVisitors],
  ['New accounts', (n) => n.newAccounts],
  ['Activated', activation],
  ['Active on the website', (n) => n.active.web],
  ['Active with an AI agent', (n) => n.active.agent],
  ['Active with the WordPress plugin', (n) => n.active.wordpress],
  ['Active with the API', (n) => n.active.api],
  ['New trials', (n) => n.newTrials],
  ['New customers', (n) => n.newCustomers],
  ['Cancellations scheduled', (n) => n.cancelScheduled],
  ['Trials ended without payment', (n) => n.trialsEndedUnpaid],
  ['Customers lost', (n) => n.customersEnded],
  ['Accounts deleted', (n) => n.deleted],
  ['New error types', (n) => n.newErrorTypes],
];

/** `week` is the Monday, 'YYYY-MM-DD'. */
export function summaryText(week: string, now: WeekNumbers, before: WeekNumbers): string {
  return [
    `The week from ${week} (Monday to Sunday, UTC), without our own accounts.`,
    '',
    ...LINES.map(([label, value]) => `${label}: ${value(now)} (week before: ${value(before)})`),
    '',
    'An account has 7 days to become activated, so the first of the two numbers can still grow.',
    new URL('/admin', ownAddress()).href,
  ].join('\n');
}

/** Sends the last complete week once, on Monday or as soon as the server runs again. Never rejects. */
export async function runWeeklySummary(
  now: Date = new Date(),
  deps: WeeklySummaryDeps = defaultDeps,
): Promise<'sent' | 'not_due' | 'already_sent' | 'failed'> {
  const thisWeek = weekStart(now.getTime());
  if (now.getTime() < thisWeek + DUE_AFTER_MS) return 'not_due';
  const week = isoDay(thisWeek - WEEK_MS);
  try {
    if (await deps.wasSent(week)) return 'already_sent';
    const [last, before] = await Promise.all([
      deps.numbers(new Date(thisWeek - WEEK_MS)),
      deps.numbers(new Date(thisWeek - 2 * WEEK_MS)),
    ]);
    await deps.send(`Week of ${week}`, summaryText(week, last, before));
    await deps.markSent(week);
    return 'sent';
  } catch (error) {
    console.error(`[weekly-summary] failed, next try in an hour: ${errorKind(error)}`);
    return 'failed';
  }
}

export function startWeeklySummarySchedule(): NodeJS.Timeout {
  void runWeeklySummary();
  return setInterval(() => void runWeeklySummary(), HOUR_MS);
}
