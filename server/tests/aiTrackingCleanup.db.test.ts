import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';

/**
 * The SQL of the daily AI tracking cleanup that the mocked suite cannot prove.
 * See helpers/aiTrackingDb.ts for the guard and the lock.
 */
const DAY_MS = 86_400_000;

describe.skipIf(!DB_TESTS)('ai tracking cleanup on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-cleanup-db');
  let cleanup: typeof import('../cleanup');

  beforeAll(async () => {
    await t.open();
    cleanup = await import('../cleanup');
  }, OPEN_TIMEOUT_MS);
  afterAll(() => t.close(), 60_000);

  it('deletes the old texts and keeps the young ones, the runs and the sources', async () => {
    const now = new Date();
    const site = await t.site('purge');
    const textOfAge = async (days: number) => {
      const runId = await t.run(site.domainId, { status: 'done' });
      await t.pool.query(
        'INSERT INTO ai_answer_texts (run_id, text, created_at) VALUES ($1, $2, $3)',
        [runId, 'answer', new Date(now.getTime() - days * DAY_MS)],
      );
      return runId;
    };
    const old = await textOfAge(91);
    const young = await textOfAge(89);
    const url = `https://${t.sourceHost}/page`;
    await t.pool.query('INSERT INTO ai_source_urls (url, host) VALUES ($1, $2)', [
      url,
      t.sourceHost,
    ]);
    await t.pool.query(
      `INSERT INTO ai_answer_sources (run_id, position, source_url_id)
       SELECT $1, 1, id FROM ai_source_urls WHERE url = $2`,
      [old, url],
    );

    expect(await cleanup.purgeOldAnswerTexts(now)).toBeGreaterThanOrEqual(1);

    const { rows: texts } = await t.pool.query(
      'SELECT run_id FROM ai_answer_texts WHERE run_id = ANY($1::uuid[])',
      [[old, young]],
    );
    expect(texts).toEqual([{ run_id: young }]);
    expect((await t.row(old)).status).toBe('done');
    const { rows: sources } = await t.pool.query(
      'SELECT position FROM ai_answer_sources WHERE run_id = $1',
      [old],
    );
    expect(sources).toEqual([{ position: 1 }]);
  });

  it('reads the size of the database and of 5 tables', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('DB_SIZE_ALERT_GB', '1000000');
    try {
      await cleanup.checkDatabaseSize();
      expect(warn.mock.calls.flat()).toEqual([
        expect.stringMatching(
          /^\[db-size\] database \d+\.\d\d GB; largest tables: (\w+ \d+\.\d\d GB(, )?){5}$/,
        ),
      ]);
    } finally {
      vi.unstubAllEnvs();
      warn.mockRestore();
    }
  });
});
