import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Which finished report the scan cache reuses, by its `ai_status` and its age.
 * The condition reads JSON, so only a real database can prove it. Runs only
 * with WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db.
 * Never prints the URL. Every row carries the run ID and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 60_000;
const MINUTE = 60_000;
const session = `cache-db-${randomBytes(4).toString('hex')}`;

describe.skipIf(!RUN)('the scan cache on a real database', { timeout: TIMEOUT_MS }, () => {
  let pool: (typeof import('../db'))['pool'] | undefined;
  let findCachedAnalysis: (typeof import('../workers/analysis/contentHashService'))['findCachedAnalysis'];

  beforeAll(async () => {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    ({ pool } = await import('../db'));
    // The cache never reuses a report from before the process started, and it
    // reads that time on import. Import it "3 hours ago", so that the age of a
    // row decides here.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 180 * MINUTE });
    try {
      ({ findCachedAnalysis } = await import('../workers/analysis/contentHashService'));
    } finally {
      vi.useRealTimers();
    }
  }, TIMEOUT_MS);

  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM analysis_reports WHERE session_id = $1', [session]);
    await pool.end();
  }, TIMEOUT_MS);

  /** Stores one finished report and returns its id. */
  async function store(url: string, results: object | null, ageMinutes: number, clone = false) {
    const { rows } = await pool!.query(
      `INSERT INTO analysis_reports
         (session_id, url, status, content_hash, ai_prompt_results, from_cache, created_at)
       VALUES ($1, $2, 'complete', 'hash', $3::jsonb, $4, $5) RETURNING id`,
      [
        session,
        url,
        results && JSON.stringify(results),
        clone,
        new Date(Date.now() - ageMinutes * MINUTE),
      ],
    );
    return rows[0].id as string;
  }
  const pageUrl = (name: string) => `https://${session}.example.com/${encodeURIComponent(name)}`;
  const failed = (reason: string) => ({ ai_status: { reason } });

  it.each<[string, object | null, number, boolean]>([
    ['SQL NULL', null, 90, true],
    ['no status', {}, 90, true],
    ['no_key', failed('no_key'), 90, true],
    ['key_refused', failed('key_refused'), 90, true],
    ['limit_reached, 50 minutes old', failed('limit_reached'), 50, true],
    ['limit_reached, 70 minutes old', failed('limit_reached'), 70, false],
    ['error, 50 minutes old', failed('error'), 50, true],
    ['error, 70 minutes old', failed('error'), 70, false],
  ])('%s', async (name, results, ageMinutes, reused) => {
    const url = pageUrl(name);
    const id = await store(url, results, ageMinutes);
    expect(await findCachedAnalysis(url, 'hash')).toBe(reused ? id : null);
  });

  // A clone is a new row with a new created_at. If it counted, a scan every 50
  // minutes would repeat the first failure without end.
  it('does not let a clone of a failed report extend the hour', async () => {
    const url = pageUrl('clone');
    const original = await store(url, failed('limit_reached'), 50);
    await store(url, failed('limit_reached'), 10, true);
    expect(await findCachedAnalysis(url, 'hash')).toBe(original);

    const old = pageUrl('clone of an old one');
    await store(old, failed('limit_reached'), 70);
    await store(old, failed('limit_reached'), 20, true);
    expect(await findCachedAnalysis(old, 'hash')).toBeNull();
  });
});
