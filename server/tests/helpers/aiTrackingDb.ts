import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from '@neondatabase/serverless';

/**
 * Shared setup of the db tests that work on ai_tracking_runs. Runs only with
 * WP_DB_TESTS=1 against the e2e test database in ~/.genready-e2e-db. Never
 * prints the URL.
 *
 * claimRuns, planDueRuns and expireStale work on the whole table, so a second
 * test file (or a second copy of the same file) could claim the rows of this
 * one. open() takes one advisory lock for the whole file, so these files run
 * one after the other. A new db test that makes pending runs or calls one of
 * these functions must use this helper too.
 */
export const DB_TESTS = process.env.WP_DB_TESTS === '1';
/** The vendor task id of submittedRun(). */
export const TASK_ID = 'task';
/** Long enough to wait for the other files that hold the lock. */
export const OPEN_TIMEOUT_MS = 300_000;

export interface Site {
  userId: string;
  domainId: string;
  hostname: string;
}

interface SiteOptions {
  plan?: string;
  verified?: boolean;
  archived?: boolean;
  /** False: no profile row. */
  profile?: boolean;
  profileStatus?: string;
  schedule?: string;
  slotMinute?: number;
  nextRunDate?: string | null;
}

interface RunOptions {
  engine?: string;
  kind?: string;
  runDate?: string;
  status?: string;
  attempts?: number;
  taskId?: string | null;
  reserved?: number;
  leaseUntil?: Date | null;
  submittedAt?: Date | null;
  createdAt?: string;
}

export class AiTrackingDb {
  private readonly tag: string;
  private lockClient: PoolClient | null = null;
  pool!: Pool;

  constructor(name: string) {
    this.tag = `${name}-${randomBytes(4).toString('hex')}`;
  }

  async open(): Promise<void> {
    const testUrl = readFileSync(join(homedir(), '.genready-e2e-db'), 'utf8').trim();
    if (!testUrl || process.env.DATABASE_URL !== testUrl) {
      throw new Error('Refusing to run: DATABASE_URL is not the e2e test database.');
    }
    this.pool = (await import('../../db')).pool;
    this.lockClient = await this.pool.connect();
    await this.lockClient.query('BEGIN');
    await this.lockClient.query(`SELECT pg_advisory_xact_lock(hashtext('ai_tracking_db_tests'))`);
  }

  /** Removes the rows of this file, then gives the lock to the next file. */
  async close(): Promise<void> {
    if (!this.pool) return;
    try {
      await this.pool.query('DELETE FROM users WHERE email LIKE $1', [`${this.tag}-%`]);
      await this.pool.query('DELETE FROM ai_source_urls WHERE host LIKE $1', [`${this.tag}%`]);
    } finally {
      if (this.lockClient) {
        await this.lockClient.query('ROLLBACK').catch(() => undefined);
        this.lockClient.release();
      }
      await this.pool.end();
    }
  }

  /** The host for the source URLs of this file. close() removes the URLs on every host with the tag. */
  get sourceHost(): string {
    return `${this.tag}.sources.example`;
  }

  async site(name: string, o: SiteOptions = {}): Promise<Site> {
    const hostname = `${this.tag}-${name}.example.com`;
    const userId = await this.insert(
      'INSERT INTO users (email, name, plan) VALUES ($1, $2, $3) RETURNING id',
      [`${this.tag}-${name}@example.com`, name, o.plan ?? 'pro'],
    );
    const domainId = await this.insert(
      `INSERT INTO domains (user_id, hostname, verification_token, verification_status, archived_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        userId,
        hostname,
        randomBytes(8).toString('hex'),
        o.verified === false ? 'unverified' : 'verified',
        o.archived ? new Date() : null,
      ],
    );
    if (o.profile !== false) {
      await this.pool.query(
        `INSERT INTO ai_tracking_profiles
           (domain_id, status, brand_names, country, language, schedule, slot_minute, next_run_date)
         VALUES ($1, $2, $3, 'BG', 'bg', $4, $5, $6)`,
        [
          domainId,
          o.profileStatus ?? 'draft',
          ['GenReady'],
          o.schedule ?? 'mwf',
          o.slotMinute ?? 0,
          o.nextRunDate ?? null,
        ],
      );
    }
    return { userId, domainId, hostname };
  }

  /** One more domain of an account, without a profile. */
  domain(
    userId: string,
    name: string,
    o: { archived?: boolean; hostname?: string } = {},
  ): Promise<string> {
    return this.insert(
      `INSERT INTO domains (user_id, hostname, verification_token, verification_status, archived_at)
       VALUES ($1, $2, $3, 'verified', $4) RETURNING id`,
      [
        userId,
        o.hostname ?? `${this.tag}-${name}.example.com`,
        randomBytes(8).toString('hex'),
        o.archived ? new Date() : null,
      ],
    );
  }

  prompt(
    domainId: string,
    kind = 'track',
    retired = false,
    o: { text?: string; branded?: boolean } = {},
  ): Promise<string> {
    return this.insert(
      `INSERT INTO ai_tracking_prompts (domain_id, text, search_query, "group", source, kind, retired_at, branded)
       VALUES ($1, $4, 'the query', 'topic', 'user', $2, $3, $5) RETURNING id`,
      [domainId, kind, retired ? new Date() : null, o.text ?? 'the prompt', o.branded ?? false],
    );
  }

  /** Removes the accounts of this file (and their sites) at once, so a later test sees only its own. */
  async removeSites(): Promise<void> {
    await this.pool.query('DELETE FROM users WHERE email LIKE $1', [`${this.tag}-%`]);
  }

  /** One run. Without a promptId it gets its own prompt of the same kind. */
  async run(domainId: string, o: RunOptions & { promptId?: string } = {}): Promise<string> {
    const kind = o.kind ?? 'track';
    return this.insert(
      `INSERT INTO ai_tracking_runs
         (domain_id, prompt_id, engine, kind, run_date, status, attempts, vendor_task_id,
          credits_reserved, lease_until, submitted_at, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [
        domainId,
        o.promptId ?? (await this.prompt(domainId, kind)),
        o.engine ?? 'chatgpt',
        kind,
        o.runDate ?? '2001-01-01',
        o.status ?? 'pending',
        o.attempts ?? 0,
        o.taskId ?? null,
        o.reserved ?? 0,
        o.leaseUntil ?? null,
        o.submittedAt ?? null,
        o.createdAt ?? '2000-01-01T00:00:00Z',
      ],
    );
  }

  /**
   * A done run with the facts, an answer text and one cited URL. The URL is
   * `https://<sourceHost>/<slug>`. Returns the run id.
   */
  async citedRun(
    domainId: string,
    slug: string,
    o: {
      runDate: string;
      kind?: string;
      status?: string;
      branded?: boolean;
      mentioned?: boolean;
      text?: string | null;
      entities?: string[];
      /** Cite the same URL a second time, at position 2 of the same run. */
      extraPosition?: boolean;
    },
  ): Promise<string> {
    const kind = o.kind ?? 'track';
    const promptId = await this.insert(
      `INSERT INTO ai_tracking_prompts (domain_id, text, search_query, "group", source, kind, branded)
       VALUES ($1, 'the prompt', 'the query', 'topic', 'user', $2, $3) RETURNING id`,
      [domainId, kind, o.branded ?? false],
    );
    const runId = await this.run(domainId, {
      promptId,
      kind,
      runDate: o.runDate,
      status: o.status ?? 'done',
    });
    await this.pool.query(
      'UPDATE ai_tracking_runs SET mentioned = $2, entities = $3 WHERE id = $1',
      [runId, o.mentioned ?? false, o.entities ?? ['Acme']],
    );
    if (o.text !== null) {
      await this.pool.query('INSERT INTO ai_answer_texts (run_id, text) VALUES ($1, $2)', [
        runId,
        o.text ?? 'the answer text',
      ]);
    }
    const urlId = await this.insert(
      `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, $2, 'label')
       ON CONFLICT (url) DO UPDATE SET host = EXCLUDED.host RETURNING id`,
      [`https://${this.sourceHost}/${slug}`, this.sourceHost],
    );
    await this.pool.query(
      'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, 1, $2)',
      [runId, urlId],
    );
    if (o.extraPosition) {
      await this.pool.query(
        'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, 2, $2)',
        [runId, urlId],
      );
    }
    return runId;
  }

  /** The built list of one week of a site: one ai_gap_builds row and one ai_gap_weeks row per place. */
  async gapWeek(
    domainId: string,
    weekStart: string,
    places: {
      placeKey: string;
      kind?: string;
      answers?: number;
      promptIds?: string[];
      exampleUrls?: string[];
      title?: string | null;
    }[],
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places)
       VALUES ($1, $2, NOW(), $3)`,
      [domainId, weekStart, places.length],
    );
    for (const [index, place] of places.entries()) {
      await this.pool.query(
        `INSERT INTO ai_gap_weeks
           (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls, title)
         VALUES ($1, $2, $3, $4, $5, $6, $7::uuid[], $8::text[], $9)`,
        [
          domainId,
          weekStart,
          place.placeKey,
          place.kind ?? 'platform',
          index + 1,
          place.answers ?? 3,
          place.promptIds ?? [],
          place.exampleUrls ?? [],
          place.title ?? null,
        ],
      );
    }
  }

  /** A run that waits for an answer. No claim can take it. */
  submittedRun(domainId: string, o: RunOptions = {}): Promise<string> {
    return this.run(domainId, {
      status: 'submitted',
      taskId: TASK_ID,
      reserved: 5,
      submittedAt: new Date(),
      ...o,
    });
  }

  async row(runId: string): Promise<Record<string, any>> {
    const { rows } = await this.pool.query(
      'SELECT *, run_date::text AS run_date FROM ai_tracking_runs WHERE id = $1',
      [runId],
    );
    return rows[0];
  }

  /** Ends every run of this file, so no later claim of this or another file takes it. */
  async settleRuns(): Promise<void> {
    await this.pool.query(
      `UPDATE ai_tracking_runs r SET status = 'skipped' FROM domains d, users u
       WHERE d.id = r.domain_id AND u.id = d.user_id AND u.email LIKE $1
         AND r.status IN ('pending', 'submitted')`,
      [`${this.tag}-%`],
    );
  }

  private async insert(text: string, params: unknown[]): Promise<string> {
    return (await this.pool.query(text, params)).rows[0].id as string;
  }
}
