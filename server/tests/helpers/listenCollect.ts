/**
 * Shared parts of the Listen collect tests on a real database: a Bright Data that lives in memory,
 * and the rows and records the tests build. No import here opens the database pool.
 */
import { VendorError } from '../../services/aiTracking/vendors/types';
import type { BrightData, DatasetCall } from '../../services/listen/brightdata';
import type { AiTrackingDb } from './aiTrackingDb';

export const DAY = 86_400_000;

/** A Bright Data that lives in memory. It counts every call and never uses the network. */
export class FakeBd implements BrightData {
  triggers: { dataset: DatasetCall; inputs: Record<string, unknown>[] }[] = [];
  progressCalls: string[] = [];
  downloadCalls: string[] = [];
  serpCalls: string[] = [];
  state: 'running' | 'ready' | 'failed' = 'ready';
  /** The state of one snapshot, before `state`. */
  stateOf = new Map<string, 'running' | 'ready' | 'failed'>();
  /** The records that a download returns, by dataset. */
  data: Partial<Record<DatasetCall, unknown>> = {};
  /** The SERP answer by query. A query that is not here gets an empty answer. */
  serpAnswers = new Map<string, unknown>();
  /** An error to throw, by operation (and, for a trigger, dataset; for SERP, a part of the query). */
  failTrigger = new Map<DatasetCall, VendorError>();
  failDownload: VendorError | null = null;
  failSerp = new Map<string, VendorError>();
  /** An error for a keyword trigger whose inputs hold one of these keywords. */
  failKeyword = new Map<string, VendorError>();
  /** The dataset of each snapshot id. A test can add the id of a ref that it inserts itself. */
  datasetOf = new Map<string, DatasetCall>();

  trigger(dataset: DatasetCall, inputs: Record<string, unknown>[]): Promise<string> {
    const error = this.failTrigger.get(dataset);
    if (error) return Promise.reject(error);
    for (const input of inputs) {
      const down = this.failKeyword.get(String(input.keyword));
      if (down) return Promise.reject(down);
    }
    this.triggers.push({ dataset, inputs });
    const id = `snap-${this.triggers.length}`;
    this.datasetOf.set(id, dataset);
    return Promise.resolve(id);
  }
  progress(id: string): Promise<'running' | 'ready' | 'failed'> {
    this.progressCalls.push(id);
    return Promise.resolve(this.stateOf.get(id) ?? this.state);
  }
  download(id: string): Promise<unknown> {
    this.downloadCalls.push(id);
    if (this.failDownload) return Promise.reject(this.failDownload);
    return Promise.resolve(this.data[this.datasetOf.get(id) as DatasetCall] ?? []);
  }
  serp(query: string): Promise<unknown> {
    this.serpCalls.push(query);
    for (const [part, error] of this.failSerp)
      if (query.includes(part)) return Promise.reject(error);
    return Promise.resolve(this.serpAnswers.get(query) ?? { organic: [] });
  }
  count(dataset: DatasetCall): number {
    return this.triggers.filter((t) => t.dataset === dataset).length;
  }
  /** The URLs that the triggers of a dataset sent. */
  sent(dataset: DatasetCall): unknown[] {
    return this.triggers
      .filter((t) => t.dataset === dataset)
      .flatMap((t) => t.inputs.map((i) => i.url));
  }
}

/** The rows and records of one collect test file. `sub` is a subreddit name that only it uses. */
export function listenCollectKit(t: AiTrackingDb, week: string, now: Date, sub: string) {
  const fresh = new Date(now.getTime() - 2 * DAY).toISOString();
  const old = new Date(now.getTime() - 20 * DAY).toISOString();
  const thread = (id: string) => `https://www.reddit.com/r/${sub}/comments/${id}/`;

  async function cleanup(): Promise<void> {
    await t.removeSites();
    await t.pool.query(`DELETE FROM ai_source_urls WHERE url LIKE $1`, [
      `https://www.reddit.com/r/${sub}/%`,
    ]);
    await t.pool.query(
      `DELETE FROM ai_spend_daily WHERE day >= '2031-01-01' AND day < '2032-01-01'`,
    );
  }

  const activeSite = (name: string, o: { plan?: string } = {}) =>
    t.site(name, { plan: o.plan, profileStatus: 'active' });

  async function addJob(domainId: string, topics = ['crm tools', 'invoice software']) {
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, created_at)
       VALUES ($1, $2, $3, 'waiting', $4)`,
      [domainId, week, topics, now],
    );
  }

  /** A job in `status` with these refs, made at `createdAt`. */
  async function jobWithRefs(
    domainId: string,
    status: 'waiting' | 'collecting',
    refs: unknown[],
    createdAt: Date = now,
    topics = ['crm tools'],
  ) {
    await t.pool.query(
      `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, snapshots, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [domainId, week, topics, status, JSON.stringify(refs), createdAt],
    );
  }

  async function jobOf(domainId: string) {
    const { rows } = await t.pool.query(
      `SELECT status, error, snapshots, counts, lease_until FROM ai_listen_jobs WHERE domain_id = $1`,
      [domainId],
    );
    return rows[0];
  }

  async function postsOf(domainId: string) {
    const { rows } = await t.pool.query(
      `SELECT source, url, community, title, excerpt, score, comments, topic, cited_answers
         FROM ai_listen_posts WHERE domain_id = $1 ORDER BY url`,
      [domainId],
    );
    return rows;
  }

  async function credits(kind: string): Promise<number> {
    const { rows } = await t.pool.query(
      `SELECT COALESCE(SUM(credits), 0)::int AS n FROM ai_spend_daily WHERE kind = $1 AND day = $2`,
      [kind, week],
    );
    return rows[0].n;
  }

  /** A done track run whose answer cites a Reddit thread. */
  async function citedThread(
    domainId: string,
    id: string,
    o: { mentioned?: boolean; runDate?: string; branded?: boolean } = {},
  ): Promise<void> {
    const promptId = await t.prompt(domainId, 'track', false, { branded: o.branded ?? false });
    const runId = await t.run(domainId, {
      promptId,
      kind: 'track',
      runDate: o.runDate ?? '2031-03-05',
      status: 'done',
    });
    await t.pool.query('UPDATE ai_tracking_runs SET mentioned = $2 WHERE id = $1', [
      runId,
      o.mentioned ?? false,
    ]);
    const { rows } = await t.pool.query(
      `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, 'www.reddit.com', 'reddit')
       ON CONFLICT (url) DO UPDATE SET host = EXCLUDED.host RETURNING id`,
      [`${thread(id)}some_slug/`],
    );
    await t.pool.query(
      'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, 1, $2)',
      [runId, rows[0].id],
    );
  }

  /** A Reddit post record of a collect by URL, with the fields of the probe. No author field. */
  const redditRec = (id: string, over: Record<string, unknown> = {}) => ({
    post_id: id,
    url: `${thread(id)}a_post/`,
    title: `Post ${id}`,
    description: `Text of ${id}`,
    num_comments: 4,
    num_upvotes: 20,
    date_posted: fresh,
    community_name: sub,
    archived: 'false',
    locked_post: false,
    ...over,
  });

  /**
   * A Reddit post record of the discover by keyword, in the shape of the probe of 2026-12-21:
   * `input` holds the post URL, `discovery_input` the keyword input.
   */
  const kwRec = (id: string, keyword: string, over: Record<string, unknown> = {}) =>
    redditRec(id, {
      input: { url: `${thread(id)}a_post/` },
      discovery_input: { keyword, date: 'Past week', num_of_posts: 9, sort_by: '' },
      ...over,
    });

  /** The keyword ref of a job whose discover by keyword gave 0 kept posts: the fallback is due. */
  const dueRef = (at: Date = now) => ({
    call: 'reddit_posts_keyword',
    snapshotId: 'kw-1',
    state: 'stored',
    fallback: 'due',
    fallbackAt: at.toISOString(),
  });

  const xRec = (user: string, id: string, over: Record<string, unknown> = {}) => ({
    url: `https://x.com/${user}/status/${id}`,
    description: `Tweet ${id}`,
    likes: 7,
    replies: 1,
    date_posted: fresh,
    ...over,
  });

  /** The Google answer for `site:reddit.com <keyword>`: links to these threads. */
  function serpFinds(bd: FakeBd, keyword: string, ids: string[], extra: string[] = []): void {
    bd.serpAnswers.set(`site:reddit.com ${keyword}`, {
      organic: [
        ...ids.map((id) => ({ link: `${thread(id)}a_post/` })),
        ...extra.map((link) => ({ link })),
      ],
    });
  }

  return {
    fresh,
    old,
    thread,
    cleanup,
    activeSite,
    addJob,
    jobWithRefs,
    jobOf,
    postsOf,
    credits,
    citedThread,
    redditRec,
    kwRec,
    dueRef,
    xRec,
    serpFinds,
  };
}

export { VendorError };
