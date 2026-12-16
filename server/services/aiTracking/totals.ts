/** The weekly totals of AI visibility tracking (ai_tracking_weekly), made again from the runs. */
import { pool } from '../../db';
import { inTransaction } from './transaction';
import { summarizeWeek, type RunFact } from './analysis';
import { addDays } from './schedule';

const FACTS_SQL = `
  SELECT r.engine, q.branded, r.run_date::text AS "runDate", r.status,
         r.empty_answer AS "emptyAnswer", r.aio_present AS "aioPresent", r.mentioned, r.cited
  FROM ai_tracking_runs r JOIN ai_tracking_prompts q ON q.id = r.prompt_id
  WHERE r.domain_id = $1 AND r.kind = 'track' AND r.run_date >= $2::date AND r.run_date < $3::date`;

const UPSERT_SQL = `
  INSERT INTO ai_tracking_weekly
    (domain_id, week_start, engine, branded, answers, mentioned, cited,
     aio_queries, aio_present, run_days, low_pct, high_pct)
  SELECT $1, $2::date, t.*
  FROM unnest($3::text[], $4::boolean[], $5::int[], $6::int[], $7::int[],
              $8::int[], $9::int[], $10::int[], $11::real[], $12::real[]) AS t
  ON CONFLICT (domain_id, week_start, engine, branded) DO UPDATE SET
    answers = EXCLUDED.answers, mentioned = EXCLUDED.mentioned, cited = EXCLUDED.cited,
    aio_queries = EXCLUDED.aio_queries, aio_present = EXCLUDED.aio_present,
    run_days = EXCLUDED.run_days, low_pct = EXCLUDED.low_pct, high_pct = EXCLUDED.high_pct,
    updated_at = NOW()`;

const DELETE_GONE_SQL = `
  DELETE FROM ai_tracking_weekly w
  WHERE w.domain_id = $1 AND w.week_start = $2::date
    AND NOT EXISTS (SELECT 1 FROM unnest($3::text[], $4::boolean[]) AS k(engine, branded)
                    WHERE k.engine = w.engine AND k.branded = w.branded)`;

/**
 * Makes the totals of one week (`weekStart` is its Monday) from all track runs
 * of that week. Calls for the same week run one after the other, and each one
 * reads the runs after it has the lock, so the last state is right.
 */
export async function recomputeWeek(domainId: string, weekStart: string): Promise<void> {
  const weekEnd = addDays(weekStart, 7);
  await inTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `ai_tracking_week:${domainId}:${weekStart}`,
    ]);
    // The domain before its weekly rows, the same order as a domain delete: no deadlock.
    const domain = await client.query('SELECT id FROM domains WHERE id = $1 FOR KEY SHARE', [
      domainId,
    ]);
    if (domain.rows.length === 0) return;
    const { rows: facts } = await client.query<RunFact>(FACTS_SQL, [domainId, weekStart, weekEnd]);
    const weeks = summarizeWeek(facts);
    const groups = [weeks.map((w) => w.engine), weeks.map((w) => w.branded)];
    if (weeks.length > 0) {
      await client.query(UPSERT_SQL, [
        domainId,
        weekStart,
        ...groups,
        weeks.map((w) => w.answers),
        weeks.map((w) => w.mentioned),
        weeks.map((w) => w.cited),
        weeks.map((w) => w.aioQueries),
        weeks.map((w) => w.aioPresent),
        weeks.map((w) => w.runDays),
        weeks.map((w) => w.lowPct),
        weeks.map((w) => w.highPct),
      ]);
    }
    await client.query(DELETE_GONE_SQL, [domainId, weekStart, ...groups]);
  });
}

export interface DomainWeek {
  domainId: string;
  /** The Monday of the week. */
  weekStart: string;
}

/** Which of the given weeks have a finished track answer, for every domain with a profile. */
export async function listWeeksWithAnswers(weekStarts: readonly string[]): Promise<DomainWeek[]> {
  // From the profiles, so that each check uses the index on (domain_id, run_date).
  const { rows } = await pool.query<DomainWeek>(
    `SELECT p.domain_id AS "domainId", w.week_start::text AS "weekStart"
     FROM ai_tracking_profiles p CROSS JOIN unnest($1::date[]) AS w(week_start)
     WHERE EXISTS (
       SELECT 1 FROM ai_tracking_runs r
       WHERE r.domain_id = p.domain_id AND r.run_date >= w.week_start
         AND r.run_date < w.week_start + 7 AND r.kind = 'track' AND r.status = 'done')
     ORDER BY w.week_start, p.domain_id`,
    [[...weekStarts]],
  );
  return rows;
}
