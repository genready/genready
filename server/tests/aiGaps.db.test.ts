import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest';
import { AiTrackingDb, DB_TESTS, OPEN_TIMEOUT_MS } from './helpers/aiTrackingDb';
import { addDays, todayUtc } from '../services/aiTracking/schedule';
import { weekStartOf } from '../services/aiTracking/analysis';
import type { TrackingLlm } from '../services/aiTracking/llm';

// The cited page is not fetched in these tests.
vi.mock('../services/aiGaps/pageText', () => ({
  fetchPage: async () => ({ status: 200, text: 'The text of the page.' }),
  fetchPageForCheck: async () => ({ status: 200, text: 'The text of the page.' }),
}));

/** The 3b tables on a real database: each takes a row, and one open brief per place holds. */
describe.skipIf(!DB_TESTS)('ai gap tables on a real database', { timeout: 60_000 }, () => {
  const t = new AiTrackingDb('ai-gaps-db');

  beforeAll(() => t.open(), OPEN_TIMEOUT_MS);
  afterAll(async () => {
    await t.pool.query(
      `DELETE FROM ai_gap_places WHERE place_key LIKE 'ai-gaps-db-%' OR place_key LIKE $1`,
      [`https://${t.sourceHost}/%`],
    );
    await t.close();
  }, 60_000);

  it('the 3b tables exist with their keys', async () => {
    const site = await t.site('tables');
    const key = `ai-gaps-db-${site.hostname}`;
    const week = '2001-03-05';

    await t.pool.query(
      `INSERT INTO ai_gap_places (place_key, kind_model, checked_at)
       VALUES ($1, 'article', NOW())`,
      [key],
    );
    await t.pool.query(
      `INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places)
       VALUES ($1, $2, NOW(), 1)`,
      [site.domainId, week],
    );
    await t.pool.query(
      `INSERT INTO ai_gap_weeks
         (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls, title)
       VALUES ($1, $2, $3, 'article', 1, 7, ARRAY[gen_random_uuid()], ARRAY['https://a.example/x'], 'T')`,
      [site.domainId, week, key],
    );
    const briefId = (
      await t.pool.query(
        `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
         VALUES ($1, $2, 'article', '{}', '{}', '{"kind":"article"}') RETURNING id`,
        [site.domainId, key],
      )
    ).rows[0].id as string;
    await t.pool.query(
      `INSERT INTO ai_brief_checks (brief_id, checked_on, named, http_status, impressions)
       VALUES ($1, '2001-03-12', NULL, 200, 3)`,
      [briefId],
    );

    const place = (await t.pool.query('SELECT * FROM ai_gap_places WHERE place_key = $1', [key]))
      .rows[0];
    expect(place.kind_model).toBe('article');
    const weekRow = (
      await t.pool.query('SELECT answers, rank, title FROM ai_gap_weeks WHERE domain_id = $1', [
        site.domainId,
      ])
    ).rows[0];
    expect(weekRow).toEqual({ answers: 7, rank: 1, title: 'T' });
    const build = (
      await t.pool.query('SELECT places FROM ai_gap_builds WHERE domain_id = $1', [site.domainId])
    ).rows[0];
    expect(build.places).toBe(1);
    const brief = (await t.pool.query('SELECT status FROM ai_briefs WHERE id = $1', [briefId]))
      .rows[0];
    expect(brief.status).toBe('open');
    const check = (
      await t.pool.query('SELECT named, impressions FROM ai_brief_checks WHERE brief_id = $1', [
        briefId,
      ])
    ).rows[0];
    expect(check).toEqual({ named: null, impressions: 3 });

    await expect(
      t.pool.query(
        `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
         VALUES ($1, $2, 'article', '{}', '{}', '{}')`,
        [site.domainId, key],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    // A dismissed brief frees the place for a new one.
    await t.pool.query(`UPDATE ai_briefs SET status = 'dismissed' WHERE id = $1`, [briefId]);
    await t.pool.query(
      `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
       VALUES ($1, $2, 'article', '{}', '{}', '{}')`,
      [site.domainId, key],
    );
  });

  it('readCitedRows reads 28 days of done, non-branded track runs', async () => {
    const { readCitedRows } = await import('../services/aiGaps/candidates');
    const now = new Date('2026-12-18T10:00:00Z');
    const today = todayUtc(now);
    const site = await t.site('cited');
    const answered = (runDate: string, o: { branded?: boolean; kind?: string; status?: string }) =>
      t.citedRun(site.domainId, `${runDate}-${o.branded ? 'b' : 'n'}-${o.kind}-${o.status}`, {
        runDate,
        ...o,
      });

    await answered(addDays(today, -27), { kind: 'track', status: 'done' });
    await answered(addDays(today, -28), { kind: 'track', status: 'done' });
    await answered(addDays(today, -1), { kind: 'track', status: 'done', branded: true });
    await answered(addDays(today, -1), { kind: 'snapshot', status: 'done' });
    await answered(addDays(today, -1), { kind: 'track', status: 'failed' });
    // An answer that names the brand is still read (the grouping counts it apart).
    const namedRun = await t.citedRun(site.domainId, 'named', {
      runDate: addDays(today, -2),
      mentioned: true,
    });
    // One run that cites one URL at 2 positions comes back once.
    const twiceRun = await t.citedRun(site.domainId, 'twice', {
      runDate: addDays(today, -3),
      extraPosition: true,
    });

    const rows = await readCitedRows(site.domainId, now);
    const byUrl = (slug: string) => `https://${t.sourceHost}/${slug}`;
    expect(rows.map((r) => r.url).sort()).toEqual(
      [byUrl(`${addDays(today, -27)}-n-track-done`), byUrl('named'), byUrl('twice')].sort(),
    );
    expect(rows.filter((r) => r.runId === twiceRun)).toHaveLength(1);
    expect(rows.find((r) => r.runId === namedRun)).toMatchObject({
      mentioned: true,
      runDate: addDays(today, -2),
    });
    expect(rows.find((r) => r.url === byUrl(`${addDays(today, -27)}-n-track-done`))).toEqual({
      url: byUrl(`${addDays(today, -27)}-n-track-done`),
      host: t.sourceHost,
      label: 'label',
      runId: expect.any(String),
      promptId: expect.any(String),
      mentioned: false,
      runDate: addDays(today, -27),
    });
  });

  it('readAnswerFacts returns null text for a run without a stored text', async () => {
    const { readAnswerFacts } = await import('../services/aiGaps/candidates');
    const site = await t.site('facts');
    const withText = await t.citedRun(site.domainId, 'facts-a', { runDate: '2026-12-01' });
    const noText = await t.citedRun(site.domainId, 'facts-b', {
      runDate: '2026-12-01',
      text: null,
      entities: ['Beta'],
    });
    const facts = await readAnswerFacts([withText, noText]);
    expect(facts.get(withText)).toEqual({ text: 'the answer text', entities: ['Acme'] });
    expect(facts.get(noText)).toEqual({ text: null, entities: ['Beta'] });
    expect((await readAnswerFacts([])).size).toBe(0);
  });
  describe('the weekly build', () => {
    const now = new Date('2026-12-18T10:00:00Z');
    const today = todayUtc(now);
    const week = weekStartOf(now);
    const active = { profileStatus: 'active' };

    /** An active site with one done run of yesterday. */
    async function dueSite(name: string, o: { plan?: string; profileStatus?: string } = {}) {
      const site = await t.site(name, { profileStatus: 'active', ...o });
      await t.citedRun(site.domainId, `${name}-seed`, { runDate: addDays(today, -1) });
      return site;
    }

    it('sitesDue skips a site with open runs and a site built this week', async () => {
      const { sitesDue } = await import('../services/aiGaps/build');
      const due = await dueSite('due');
      const open = await dueSite('open');
      await t.run(open.domainId, { status: 'submitted', runDate: addDays(today, -40) });
      const built = await dueSite('built');
      await t.pool.query(
        'INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places) VALUES ($1, $2, NOW(), 0)',
        [built.domainId, week],
      );
      const draft = await dueSite('draft', { profileStatus: 'draft' });
      const free = await dueSite('free', { plan: 'free' });
      const old = await t.site('old', active);
      await t.citedRun(old.domainId, 'old-seed', { runDate: addDays(today, -28) });
      const noRun = await t.site('norun', active);
      // An open run of kind snapshot does not block, and a failed run does not count as done.
      const snap = await dueSite('snap');
      await t.run(snap.domainId, { kind: 'snapshot', status: 'pending' });
      // The last build was last week: the site is due, after the sites that were never built.
      const waited = await dueSite('waited');
      await t.pool.query(
        `INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places)
         VALUES ($1, $2, '2026-12-08T04:00:00Z', 0)`,
        [waited.domainId, addDays(week, -7)],
      );

      const ids = (await sitesDue(now, 10_000)).map((site) => site.domainId);
      const ours = [due, snap, waited].map((site) => site.domainId);
      expect(ids.filter((id) => ours.includes(id))).toEqual(
        [due.domainId, snap.domainId].sort().concat(waited.domainId),
      );
      for (const skipped of [open, built, draft, free, old, noRun]) {
        expect(ids).not.toContain(skipped.domainId);
      }
      expect((await sitesDue(now, 1)).length).toBe(1);
      await t.settleRuns();
    });

    it('buildWeek replaces the rows of the week', async () => {
      const { buildWeek } = await import('../services/aiGaps/build');
      const site = await t.site('build', active);
      await t.citedRun(site.domainId, 'build-a', { runDate: addDays(today, -1) });
      await t.citedRun(site.domainId, 'build-b', { runDate: addDays(today, -2) });
      await t.citedRun(site.domainId, 'build-b', { runDate: addDays(today, -3) });
      const keyOf = (slug: string) => `https://${t.sourceHost}/${slug}`;
      const insertWeek = (weekStart: string, key: string) =>
        t.pool.query(
          `INSERT INTO ai_gap_weeks
             (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls)
           VALUES ($1, $2, $3, 'article', 1, 1, '{}', '{}')`,
          [site.domainId, weekStart, key],
        );
      await insertWeek(week, 'https://stale.example/old');
      await insertWeek(addDays(week, -7), 'https://last-week.example/kept');
      const rowsOf = async (weekStart: string) =>
        (
          await t.pool.query(
            `SELECT place_key, kind, rank, answers, cardinality(prompt_ids) AS prompts, example_urls, title
               FROM ai_gap_weeks WHERE domain_id = $1 AND week_start = $2 ORDER BY rank`,
            [site.domainId, weekStart],
          )
        ).rows;

      await expect(buildWeek(site.domainId, site.hostname, null, now)).resolves.toBe(2);

      const rows = await rowsOf(week);
      // build-b has 2 answers of 2 prompts, build-a 1 answer of 1 prompt.
      expect(rows).toEqual([
        {
          place_key: keyOf('build-b'),
          kind: 'article',
          rank: 1,
          answers: 2,
          prompts: 2,
          example_urls: [keyOf('build-b')],
          title: 'label',
        },
        {
          place_key: keyOf('build-a'),
          kind: 'article',
          rank: 2,
          answers: 1,
          prompts: 1,
          example_urls: [keyOf('build-a')],
          title: 'label',
        },
      ]);
      expect((await rowsOf(addDays(week, -7))).map((r) => r.place_key)).toEqual([
        'https://last-week.example/kept',
      ]);
      const build = async () =>
        (
          await t.pool.query(
            'SELECT places, built_at FROM ai_gap_builds WHERE domain_id = $1 AND week_start = $2',
            [site.domainId, week],
          )
        ).rows[0];
      expect((await build()).places).toBe(2);

      // The second build uses the model: one place is not a gap, and the check is stored.
      const llm: TrackingLlm = {
        complete: async () =>
          JSON.stringify({
            places: [
              { placeKey: keyOf('build-a'), kind: 'not_a_gap', reason: 'a login page' },
              { placeKey: keyOf('build-b'), kind: 'own_site', reason: 'the brand' },
            ],
          }),
      };
      await expect(
        buildWeek(site.domainId, site.hostname, llm, new Date(now.getTime() + 1000)),
      ).resolves.toBe(1);
      expect((await rowsOf(week)).map((r) => [r.place_key, r.kind])).toEqual([
        [keyOf('build-b'), 'own_site'],
      ]);
      expect((await build()).places).toBe(1);
      const checks = (
        await t.pool.query('SELECT * FROM ai_gap_places WHERE place_key LIKE $1', [
          `https://${t.sourceHost}/build-%`,
        ])
      ).rows;
      // own_site is never stored, and the reason of the model is not stored at all.
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({ place_key: keyOf('build-a'), kind_model: 'not_a_gap' });
      expect(Object.keys(checks[0]).sort()).toEqual(['checked_at', 'kind_model', 'place_key']);
      expect(JSON.stringify(checks)).not.toContain('login page');
    });

    it('purgeOldGapWeeks deletes lists and builds older than 26 weeks', async () => {
      const cleanup = await import('../cleanup');
      const site = await t.site('purge');
      const oldWeek = addDays(week, -26 * 7 - 7);
      const keptWeek = addDays(week, -26 * 7);
      for (const weekStart of [oldWeek, keptWeek]) {
        await t.pool.query(
          `INSERT INTO ai_gap_weeks
             (domain_id, week_start, place_key, kind, rank, answers, prompt_ids, example_urls)
           VALUES ($1, $2, 'https://purge.example/x', 'article', 1, 1, '{}', '{}')`,
          [site.domainId, weekStart],
        );
        await t.pool.query(
          'INSERT INTO ai_gap_builds (domain_id, week_start, built_at, places) VALUES ($1, $2, NOW(), 1)',
          [site.domainId, weekStart],
        );
      }
      expect(await cleanup.purgeOldGapWeeks(now)).toBeGreaterThanOrEqual(2);
      for (const table of ['ai_gap_weeks', 'ai_gap_builds']) {
        const { rows } = await t.pool.query(
          `SELECT week_start::text AS week_start FROM ${table} WHERE domain_id = $1`,
          [site.domainId],
        );
        expect(rows).toEqual([{ week_start: keptWeek }]);
      }
    });
  });

  describe('the Listen cards (phase 3d)', () => {
    // A far week: no real job or list of today is in the way.
    const now = new Date('2031-03-12T10:00:00Z');
    const week = weekStartOf(now);
    const today = todayUtc(now);
    const hoursAgo = (n: number) => new Date(now.getTime() - n * 3_600_000);

    beforeEach(() => {
      vi.stubEnv('BRIGHTDATA_API_KEY', 'test-key');
      vi.stubEnv('BRIGHTDATA_SERP_ZONE', 'test-zone');
      vi.stubEnv('LISTEN_ENABLED', '1');
      vi.stubEnv('CLORO_API_KEY', 'test-key');
      vi.stubEnv('AI_TRACKING_ENABLED', '1');
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      await t.removeSites();
    });

    async function site(name: string) {
      const s = await t.site(name, { profileStatus: 'active' });
      await t.citedRun(s.domainId, `${name}-a`, { runDate: addDays(today, -1) });
      return s;
    }

    async function job(
      domainId: string,
      status: string,
      o: { createdAt?: Date; selection?: unknown } = {},
    ) {
      await t.pool.query(
        `INSERT INTO ai_listen_jobs (domain_id, week_start, topics, status, selection, created_at)
         VALUES ($1, $2, '{}', $3, $4::jsonb, $5)`,
        [
          domainId,
          week,
          status,
          o.selection === undefined ? null : JSON.stringify(o.selection),
          o.createdAt ?? hoursAgo(1),
        ],
      );
    }

    const THREAD_A = 'https://www.reddit.com/r/crm/comments/aaa111/';
    const THREAD_B = 'https://www.reddit.com/r/crm/comments/bbb222/';

    async function posts(domainId: string) {
      const insert = (url: string, cited: number, title: string) =>
        t.pool.query(
          `INSERT INTO ai_listen_posts
             (domain_id, week_start, source, url, cited_answers, community, title, excerpt, posted_at)
           VALUES ($1, $2, 'reddit', $3, $4, 'r/crm', $5, 'An excerpt', $6)`,
          [domainId, week, url, cited, title, hoursAgo(30)],
        );
      await insert(THREAD_A, 4, 'Best CRM?');
      await insert(THREAD_B, 0, 'Cheap CRM');
    }

    const SELECTION = {
      threads: [
        { url: THREAD_A, fit: 'Asks which CRM to use', promptIds: [], cited: true },
        { url: THREAD_B, fit: 'Wants a cheap tool', promptIds: [], cited: false },
      ],
      topics: [
        {
          title: 'CRM for tiny teams',
          question: 'What should a team of 3 use?',
          postUrls: [THREAD_A, THREAD_B],
          promptIds: [],
        },
      ],
    };

    async function weekRows(domainId: string) {
      return (
        await t.pool.query(
          `SELECT place_key, kind, rank, answers, title, note, example_urls
             FROM ai_gap_weeks WHERE domain_id = $1 AND week_start = $2 ORDER BY rank`,
          [domainId, week],
        )
      ).rows;
    }

    it('listenBlocksBuild: true for a waiting or collecting job younger than 6 hours only', async () => {
      const { listenBlocksBuild } = await import('../services/aiGaps/build');
      const young = await site('block-young');
      await job(young.domainId, 'collecting', { createdAt: hoursAgo(1) });
      const waiting = await site('block-waiting');
      await job(waiting.domainId, 'waiting', { createdAt: hoursAgo(5) });
      const old = await site('block-old');
      await job(old.domainId, 'collecting', { createdAt: hoursAgo(7) });
      const done = await site('block-done');
      await job(done.domainId, 'done', { createdAt: hoursAgo(1), selection: SELECTION });
      const skipped = await site('block-skipped');
      await job(skipped.domainId, 'skipped', { createdAt: hoursAgo(1) });
      const none = await site('block-none');

      const blocks = (id: string) => listenBlocksBuild(id, week, now);
      expect(await blocks(young.domainId)).toBe(true);
      expect(await blocks(waiting.domainId)).toBe(true);
      for (const s of [old, done, skipped, none]) expect(await blocks(s.domainId)).toBe(false);

      vi.stubEnv('LISTEN_ENABLED', '0');
      expect(await blocks(young.domainId)).toBe(false);
    });

    it('stores the 3b rows, then the cards ranked after them, with the thread url as key', async () => {
      const { buildWeek } = await import('../services/aiGaps/build');
      const s = await site('cards');
      await job(s.domainId, 'done', { selection: SELECTION });
      await posts(s.domainId);

      await expect(buildWeek(s.domainId, s.hostname, null, now)).resolves.toBe(4);

      const rows = await weekRows(s.domainId);
      expect(rows.map((r) => [r.kind, r.rank])).toEqual([
        ['article', 1],
        ['listen_thread', 2],
        ['listen_thread', 3],
        ['listen_topic', 4],
      ]);
      expect(rows[0].note).toBeNull();
      expect(rows[1]).toMatchObject({
        place_key: THREAD_A,
        answers: 4,
        title: 'Best CRM?',
        note: 'Asks which CRM to use',
        example_urls: [THREAD_A],
      });
      expect(rows[2]).toMatchObject({
        place_key: THREAD_B,
        answers: 0,
        note: 'Wants a cheap tool',
      });
      expect(rows[3]).toMatchObject({
        place_key: `topic:${week}:1`,
        answers: 0,
        title: 'CRM for tiny teams',
        note: 'What should a team of 3 use?',
        example_urls: [THREAD_A, THREAD_B],
      });
      // The key of a thread card is the url of its post, exactly. Task 6 compares them.
      const { rows: join } = await t.pool.query(
        `SELECT g.place_key FROM ai_gap_weeks g
           JOIN ai_listen_posts p ON p.domain_id = g.domain_id AND p.week_start = g.week_start
                                 AND p.url = g.place_key
          WHERE g.domain_id = $1 AND g.week_start = $2 AND g.kind = 'listen_thread'
          ORDER BY g.rank`,
        [s.domainId, week],
      );
      expect(join.map((r) => r.place_key)).toEqual([THREAD_A, THREAD_B]);
      const { rows: builds } = await t.pool.query(
        'SELECT places FROM ai_gap_builds WHERE domain_id = $1 AND week_start = $2',
        [s.domainId, week],
      );
      expect(builds[0].places).toBe(4);
    });

    it('a skipped job gives a list with no Listen rows, at once', async () => {
      const { buildWeek, listenBlocksBuild } = await import('../services/aiGaps/build');
      const s = await site('capped');
      await job(s.domainId, 'skipped');
      expect(await listenBlocksBuild(s.domainId, week, now)).toBe(false);
      await expect(buildWeek(s.domainId, s.hostname, null, now)).resolves.toBe(1);
      expect((await weekRows(s.domainId)).map((r) => r.kind)).toEqual(['article']);
    });

    it('a job that is older than 6 hours is built without cards', async () => {
      const { buildWeek, listenBlocksBuild } = await import('../services/aiGaps/build');
      const s = await site('late');
      await job(s.domainId, 'collecting', { createdAt: hoursAgo(7) });
      expect(await listenBlocksBuild(s.domainId, week, now)).toBe(false);
      await buildWeek(s.domainId, s.hostname, null, now);
      expect((await weekRows(s.domainId)).map((r) => r.kind)).toEqual(['article']);
    });

    it('getGapList gives note and listen facts to thread rows and null to 3b rows', async () => {
      const { buildWeek } = await import('../services/aiGaps/build');
      const { getGapList } = await import('../services/aiGaps/briefs');
      const s = await site('list');
      await job(s.domainId, 'done', { selection: SELECTION });
      await posts(s.domainId);
      await buildWeek(s.domainId, s.hostname, null, now);

      const list = await getGapList(s.domainId, now);
      expect(list.places.map((p) => p.kind)).toEqual([
        'article',
        'listen_thread',
        'listen_thread',
        'listen_topic',
      ]);
      expect(list.places[0]).toMatchObject({ note: null, listen: null });
      expect(list.places[1]).toMatchObject({
        note: 'Asks which CRM to use',
        listen: { source: 'reddit', community: 'r/crm', postedAt: hoursAgo(30).toISOString() },
      });
      expect(list.places[3]).toMatchObject({ note: 'What should a team of 3 use?', listen: null });
    });
  });

  describe('the briefs', () => {
    const now = new Date('2026-12-18T10:00:00Z');
    const week = weekStartOf(now);
    const ARTICLE_JSON = JSON.stringify({
      kind: 'article',
      summary: 's',
      whyItMatters: 'w',
      listsNow: ['a'],
      offer: ['b'],
      pitch: { subject: 'Your page', body: 'A short pitch about the page.' },
    });
    const PLATFORM_JSON = JSON.stringify({
      kind: 'platform',
      summary: 's',
      whyItMatters: 'w',
      ideas: [1, 2, 3].map((n) => ({ title: `Idea ${n}`, points: ['a'] })),
    });
    /** A model that answers with the given JSON and keeps what it was asked. */
    function fakeLlm(answer: string, delayMs = 0) {
      const inputs: string[] = [];
      const llm: TrackingLlm = {
        complete: async (_instructions, input) => {
          inputs.push(input);
          if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
          return answer;
        },
      };
      return { llm, inputs };
    }
    const reddit = (n: number) => `host:reddit.com${n === 0 ? '' : `-${n}`}`;
    const platformPlaces = (count: number) =>
      Array.from({ length: count }, (_, i) => ({ placeKey: reddit(i), kind: 'platform' }));
    /** Inserts briefs of the site directly. Each gets its own place key. */
    async function seedBriefs(
      domainId: string,
      specs: { status?: string; createdAt: string; placeKey?: string }[],
    ) {
      for (const [i, spec] of specs.entries()) {
        await t.pool.query(
          `INSERT INTO ai_briefs
             (domain_id, place_key, kind, prompt_ids, example_urls, content, status, created_at)
           VALUES ($1, $2, 'platform', '{}', '{}', '{}', $3, $4)`,
          [domainId, spec.placeKey ?? `seed-${i}`, spec.status ?? 'open', spec.createdAt],
        );
      }
    }
    const briefCount = async (domainId: string) =>
      (
        await t.pool.query('SELECT count(*)::int AS n FROM ai_briefs WHERE domain_id = $1', [
          domainId,
        ])
      ).rows[0].n as number;

    it('the place must be in the list of the week, else of the newest built week', async () => {
      const { createBrief, BriefError } = await import('../services/aiGaps/briefs');
      const { llm } = fakeLlm(PLATFORM_JSON);
      const site = await t.site('inlist');
      await t.gapWeek(site.domainId, addDays(week, -14), [
        { placeKey: 'host:youtube.com', kind: 'platform' },
      ]);
      await t.gapWeek(site.domainId, addDays(week, -7), [
        { placeKey: 'host:quora.com', kind: 'platform' },
      ]);
      const codeOf = async (placeKey: string) => {
        try {
          await createBrief(site.userId, site.domainId, placeKey, llm, now);
        } catch (err) {
          if (err instanceof BriefError) return err.code;
          throw err;
        }
        return null;
      };
      // No build of this week: the newest build (last week) is the list.
      expect(await codeOf('host:youtube.com')).toBe('NOT_IN_LIST');
      expect(await codeOf('host:github.com')).toBe('NOT_IN_LIST');
      expect(await codeOf('host:quora.com')).toBeNull();

      // A build of this week replaces it, also an empty one.
      const empty = await t.site('inlist-empty');
      await t.gapWeek(empty.domainId, addDays(week, -7), [
        { placeKey: 'host:quora.com', kind: 'platform' },
      ]);
      await t.gapWeek(empty.domainId, week, []);
      await expect(
        createBrief(empty.userId, empty.domainId, 'host:quora.com', llm, now),
      ).rejects.toMatchObject({ code: 'NOT_IN_LIST' });
    });

    it('a brief of another site is not in this list', async () => {
      const { createBrief } = await import('../services/aiGaps/briefs');
      const { llm } = fakeLlm(PLATFORM_JSON);
      const a = await t.site('other-a');
      const b = await t.site('other-b');
      await t.gapWeek(a.domainId, week, platformPlaces(1));
      await expect(createBrief(b.userId, b.domainId, reddit(0), llm, now)).rejects.toMatchObject({
        code: 'NOT_IN_LIST',
      });
    });

    it('stores the brief, reads the citing answers and not the ones that name the brand', async () => {
      const { createBrief, getBrief, listBriefs } = await import('../services/aiGaps/briefs');
      const site = await t.site('store');
      const today = todayUtc(now);
      const slug = 'store-page';
      const url = `https://${t.sourceHost}/${slug}`;
      const named = await t.citedRun(site.domainId, slug, {
        runDate: addDays(today, -2),
        mentioned: true,
        text: 'NAMED answer',
      });
      const citing = await t.citedRun(site.domainId, slug, {
        runDate: addDays(today, -1),
        text: 'CITING answer',
      });
      const old = await t.citedRun(site.domainId, slug, {
        runDate: addDays(today, -28),
        text: 'OLD answer',
      });
      const ids = (
        await t.pool.query('SELECT prompt_id FROM ai_tracking_runs WHERE id = ANY($1::uuid[])', [
          [named, citing, old],
        ])
      ).rows.map((r) => r.prompt_id as string);
      await t.gapWeek(site.domainId, week, [
        { placeKey: url, kind: 'article', promptIds: ids, answers: 1, title: 'A page' },
      ]);
      const { llm, inputs } = fakeLlm(ARTICLE_JSON);

      const view = await createBrief(site.userId, site.domainId, url, llm, now);

      expect(view).toMatchObject({
        placeKey: url,
        kind: 'article',
        title: 'A page',
        status: 'open',
        resultUrl: null,
        doneAt: null,
        prove: null,
        prompts: [
          { text: 'the prompt', tracked: true },
          { text: 'the prompt', tracked: true },
          { text: 'the prompt', tracked: true },
        ],
      });
      expect(view.createdAt).toBe(now.toISOString());
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toContain('CITING answer');
      expect(inputs[0]).not.toContain('NAMED answer');
      expect(inputs[0]).not.toContain('OLD answer');
      expect(inputs[0]).toContain('The text of the page.');
      expect(inputs[0]).toContain('GenReady');
      expect(await getBrief(site.domainId, view.id)).toEqual(view);
      expect((await listBriefs(site.domainId)).map((b) => b.id)).toEqual([view.id]);
      // The list shows the open brief at the place.
      const { getGapList } = await import('../services/aiGaps/briefs');
      const list = await getGapList(site.domainId, now);
      expect(list.places[0]!.brief).toEqual({ id: view.id, status: 'open' });
      // A second brief of the place is refused.
      await expect(createBrief(site.userId, site.domainId, url, llm, now)).rejects.toMatchObject({
        code: 'OPEN_BRIEF',
      });
      // A brief of another site is not readable.
      const stranger = await t.site('store-stranger');
      expect(await getBrief(stranger.domainId, view.id)).toBeNull();
    });

    it('a platform brief reads the answers that cite any host of the platform', async () => {
      const { createBrief } = await import('../services/aiGaps/briefs');
      const site = await t.site('platform');
      const today = todayUtc(now);
      const promptId = await t.prompt(site.domainId);
      const cite = async (host: string, text: string, daysAgo: number) => {
        const runId = await t.run(site.domainId, {
          promptId,
          status: 'done',
          runDate: addDays(today, -daysAgo),
          engine: text === 'on reddit' ? 'perplexity' : 'chatgpt',
        });
        await t.pool.query('UPDATE ai_tracking_runs SET mentioned = FALSE WHERE id = $1', [runId]);
        await t.pool.query('INSERT INTO ai_answer_texts (run_id, text) VALUES ($1, $2)', [
          runId,
          text,
        ]);
        const urlId = (
          await t.pool.query(
            `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, $2, 'l')
             ON CONFLICT (url) DO UPDATE SET host = EXCLUDED.host RETURNING id`,
            [`https://${host}/${site.userId}/${text.length}`, host],
          )
        ).rows[0].id as string;
        await t.pool.query(
          'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, 1, $2)',
          [runId, urlId],
        );
      };
      // These hosts are not under the test tag, so close() cannot remove them: use a unique path.
      try {
        await cite('www.reddit.com', 'on reddit', 1);
        await cite('old.reddit.com', 'on old reddit', 2);
        await cite('notreddit.com', 'elsewhere', 3);
        await t.gapWeek(site.domainId, week, [
          { placeKey: 'host:reddit.com', kind: 'platform', promptIds: [promptId] },
        ]);
        const { llm, inputs } = fakeLlm(PLATFORM_JSON);
        await createBrief(site.userId, site.domainId, 'host:reddit.com', llm, now);
        expect(inputs[0]).toContain('on reddit');
        expect(inputs[0]).toContain('on old reddit');
        expect(inputs[0]).not.toContain('elsewhere');
        expect(inputs[0]).toContain('perplexity');
        expect(inputs[0]).not.toContain('The text of the page.');
      } finally {
        await t.pool.query('DELETE FROM ai_tracking_runs WHERE domain_id = $1', [site.domainId]);
        await t.pool.query(`DELETE FROM ai_source_urls WHERE url LIKE '%/${site.userId}/%'`);
      }
    });

    it('the month is the UTC month, and a dismissed brief counts', async () => {
      const { briefsLeft, createBrief } = await import('../services/aiGaps/briefs');
      const site = await t.site('month');
      await seedBriefs(site.domainId, [
        { createdAt: '2026-12-31T23:30:00Z' },
        { createdAt: '2026-12-31T23:40:00Z', status: 'dismissed' },
        { createdAt: '2026-12-31T23:50:00Z', status: 'done' },
        { createdAt: '2026-11-30T23:59:59Z' },
      ]);
      expect(await briefsLeft(site.domainId, new Date('2027-01-01T00:10:00Z'))).toBe(4);
      expect(await briefsLeft(site.domainId, new Date('2026-12-31T23:59:00Z'))).toBe(1);
      expect(await briefsLeft(site.domainId, new Date('2026-11-15T00:00:00Z'))).toBe(3);

      // 4 this month, one of them dismissed: the limit holds.
      await seedBriefs(site.domainId, [
        { createdAt: '2026-12-02T00:00:00Z', status: 'closed', placeKey: 'seed-x' },
      ]);
      await t.gapWeek(site.domainId, week, platformPlaces(1));
      const { llm } = fakeLlm(PLATFORM_JSON);
      await expect(
        createBrief(site.userId, site.domainId, reddit(0), llm, new Date('2026-12-31T23:59:00Z')),
      ).rejects.toMatchObject({ code: 'LIMIT' });
      expect(await briefCount(site.domainId)).toBe(5);
    });

    it('2 creates at the same time make 1 brief when 1 is left', async () => {
      const { createBrief, storeBrief, briefsLeft } = await import('../services/aiGaps/briefs');
      const site = await t.site('race');
      await seedBriefs(
        site.domainId,
        [1, 2, 3].map((n) => ({ createdAt: `2026-12-0${n}T00:00:00Z` })),
      );
      await t.gapWeek(site.domainId, week, platformPlaces(2));
      const { llm } = fakeLlm(PLATFORM_JSON, 50);

      // In one process the second click is BUSY.
      const results = await Promise.allSettled([
        createBrief(site.userId, site.domainId, reddit(0), llm, now),
        createBrief(site.userId, site.domainId, reddit(1), llm, now),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(failed.reason).toMatchObject({ code: 'BUSY' });
      expect(await briefCount(site.domainId)).toBe(4);
      expect(await briefsLeft(site.domainId, now)).toBe(0);

      // The lock holds without the memory flag: 2 stores at the same time, 1 slot.
      const other = await t.site('race-store');
      await seedBriefs(
        other.domainId,
        [1, 2, 3].map((n) => ({ createdAt: `2026-12-0${n}T00:00:00Z` })),
      );
      const content = JSON.parse(PLATFORM_JSON);
      const store = (placeKey: string) =>
        storeBrief(
          {
            domainId: other.domainId,
            placeKey,
            kind: 'platform',
            title: null,
            promptIds: [],
            exampleUrls: [],
            content,
          },
          now,
        );
      const stores = await Promise.allSettled([store('host:a'), store('host:b'), store('host:c')]);
      expect(stores.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      for (const r of stores) {
        if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'LIMIT' });
      }
      expect(await briefCount(other.domainId)).toBe(4);
    });

    it('2 stores for the same place make 1 brief', async () => {
      const { storeBrief } = await import('../services/aiGaps/briefs');
      const site = await t.site('same-place');
      const store = () =>
        storeBrief(
          {
            domainId: site.domainId,
            placeKey: 'host:github.com',
            kind: 'platform',
            title: null,
            promptIds: [],
            exampleUrls: [],
            content: JSON.parse(PLATFORM_JSON),
          },
          now,
        );
      const results = await Promise.allSettled([store(), store()]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(failed.reason).toMatchObject({ code: 'OPEN_BRIEF' });
    });

    it('a failed write inserts nothing and does not count', async () => {
      const { createBrief, briefsLeft } = await import('../services/aiGaps/briefs');
      const site = await t.site('failed');
      await t.gapWeek(site.domainId, week, platformPlaces(1));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { llm } = fakeLlm('not json at all');
      await expect(
        createBrief(site.userId, site.domainId, reddit(0), llm, now),
      ).rejects.toMatchObject({ code: 'WRITE_FAILED' });
      expect(await briefCount(site.domainId)).toBe(0);
      expect(await briefsLeft(site.domainId, now)).toBe(4);
      vi.restoreAllMocks();
    });

    it('a brief status shows at its place, and the list holds nothing of the model check', async () => {
      const { getGapList } = await import('../services/aiGaps/briefs');
      const site = await t.site('list');
      const promptId = await t.prompt(site.domainId);
      const key = `https://${t.sourceHost}/list-page`;
      const titled = 'https://www.reddit.com/r/video/comments/1/titled';
      const untitled = 'https://www.reddit.com/r/video/comments/2/untitled';
      await t.pool.query(
        `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, 'reddit.com', 'Best editors'),
           ($2, 'reddit.com', NULL) ON CONFLICT (url) DO NOTHING`,
        [titled, untitled],
      );
      await t.pool.query(
        `INSERT INTO ai_gap_places (place_key, kind_model, checked_at)
         VALUES ($1, 'article', NOW())`,
        [key],
      );
      await t.gapWeek(site.domainId, week, [
        { placeKey: key, kind: 'article', promptIds: [promptId], title: 'T' },
        {
          placeKey: 'host:reddit.com',
          kind: 'platform',
          promptIds: [promptId],
          exampleUrls: [titled, untitled],
        },
      ]);
      await seedBriefs(site.domainId, [
        { createdAt: '2026-12-02T00:00:00Z', status: 'dismissed', placeKey: key },
        { createdAt: '2026-12-03T00:00:00Z', status: 'done', placeKey: 'host:reddit.com' },
        // A place that left the list: its closed brief still shows.
        { createdAt: '2026-12-01T00:00:00Z', status: 'closed', placeKey: 'https://gone.example/x' },
      ]);
      const list = await getGapList(site.domainId, now);
      expect(JSON.stringify(list)).not.toMatch(/reason|kind_model|kindModel/);
      expect(list).toMatchObject({ weekStart: week, briefsLeft: 1, monthLabel: 'December' });
      // The briefs part: newest first, a done and a closed brief show, a dismissed one does not.
      expect(list.briefs.map((b) => [b.placeKey, b.status, b.host])).toEqual([
        ['host:reddit.com', 'done', 'reddit.com'],
        ['https://gone.example/x', 'closed', 'gone.example'],
      ]);
      expect(list.places).toEqual([
        {
          placeKey: key,
          kind: 'article',
          rank: 1,
          title: 'T',
          host: t.sourceHost,
          url: key,
          answers: 3,
          prompts: ['the prompt'],
          examples: [],
          // A dismissed brief shows no status: the place can get a new brief.
          brief: null,
          note: null,
          listen: null,
        },
        {
          placeKey: 'host:reddit.com',
          kind: 'platform',
          rank: 2,
          title: null,
          host: 'reddit.com',
          url: null,
          answers: 3,
          prompts: ['the prompt'],
          examples: [
            { url: titled, title: 'Best editors' },
            { url: untitled, title: null },
          ],
          brief: { id: expect.any(String), status: 'done' },
          note: null,
          listen: null,
        },
      ]);
      const nothing = await t.site('list-empty');
      expect(await getGapList(nothing.domainId, now)).toEqual({
        weekStart: null,
        builtAt: null,
        places: [],
        briefsLeft: 4,
        briefs: [],
        monthLabel: 'December',
      });
      await t.pool.query('DELETE FROM ai_gap_places WHERE place_key = $1', [key]);
    });

    it('Done and Dismiss change an open brief once', async () => {
      const { createBrief, markDone, dismiss, getBrief } =
        await import('../services/aiGaps/briefs');
      const site = await t.site('done');
      await t.gapWeek(site.domainId, week, platformPlaces(2));
      const { llm } = fakeLlm(PLATFORM_JSON);
      const first = await createBrief(site.userId, site.domainId, reddit(0), llm, now);

      await expect(markDone(site.domainId, first.id, null, now)).rejects.toMatchObject({
        code: 'URL_REQUIRED',
      });
      const later = new Date('2026-12-19T08:00:00Z');
      const done = await markDone(site.domainId, first.id, 'https://old.reddit.com/r/x/1', later);
      expect(done).toMatchObject({
        status: 'done',
        resultUrl: 'https://old.reddit.com/r/x/1',
        doneAt: later.toISOString(),
      });
      await expect(markDone(site.domainId, first.id, null, now)).rejects.toMatchObject({
        code: 'NOT_OPEN',
      });
      await expect(dismiss(site.domainId, first.id, now)).rejects.toMatchObject({
        code: 'NOT_OPEN',
      });
      // Another site cannot touch it.
      const stranger = await t.site('done-stranger');
      await expect(dismiss(stranger.domainId, first.id, now)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      const second = await createBrief(site.userId, site.domainId, reddit(1), llm, now);
      const dismissed = await dismiss(site.domainId, second.id, later);
      expect(dismissed.status).toBe('dismissed');
      expect((await getBrief(site.domainId, second.id))!.status).toBe('dismissed');
      const { closed_at: closedAt } = (
        await t.pool.query('SELECT closed_at FROM ai_briefs WHERE id = $1', [second.id])
      ).rows[0];
      expect(closedAt.toISOString()).toBe(later.toISOString());
    });

    it('an own-site brief needs a URL on the site host', async () => {
      const { markDone } = await import('../services/aiGaps/briefs');
      const site = await t.site('ownsite');
      const id = (
        await t.pool.query(
          `INSERT INTO ai_briefs (domain_id, place_key, kind, prompt_ids, example_urls, content)
           VALUES ($1, 'https://rival.example/crm', 'own_site', '{}', '{}', '{}') RETURNING id`,
          [site.domainId],
        )
      ).rows[0].id as string;
      await expect(
        markDone(site.domainId, id, 'https://rival.example/new', now),
      ).rejects.toMatchObject({ code: 'URL_WRONG_HOST' });
      const done = await markDone(site.domainId, id, `https://blog.${site.hostname}/new`, now);
      expect(done.status).toBe('done');
    });
  });

  describe('prove', () => {
    const doneAt = new Date('2026-12-01T10:00:00Z');
    const now = new Date('2026-12-18T10:00:00Z');

    /** A done run of a prompt with the facts. */
    async function answer(
      domainId: string,
      promptId: string,
      runDate: string,
      o: { mentioned: boolean; cited?: boolean; engine?: string; kind?: string; status?: string },
    ): Promise<string> {
      const runId = await t.run(domainId, {
        promptId,
        runDate,
        engine: o.engine ?? 'chatgpt',
        kind: o.kind ?? 'track',
        status: o.status ?? 'done',
      });
      await t.pool.query('UPDATE ai_tracking_runs SET mentioned = $2, cited = $3 WHERE id = $1', [
        runId,
        o.mentioned,
        o.cited ?? false,
      ]);
      return runId;
    }

    it('readSignal2 splits before and after Done and keeps a retired prompt', async () => {
      const { readSignal2 } = await import('../services/aiGaps/prove');
      const site = await t.site('signal2');
      const other = await t.site('signal2-other');
      const active = await t.prompt(site.domainId);
      const retired = await t.prompt(site.domainId, 'track', true);
      const unrelated = await t.prompt(site.domainId);
      const foreign = await t.prompt(other.domainId);
      // The 28 days before Done (11-03 to 11-30): 1 of 4 name, 2 of 4 cite.
      await answer(site.domainId, active, '2026-11-10', { mentioned: true, cited: true });
      await answer(site.domainId, active, '2026-11-12', { mentioned: false, cited: true });
      await answer(site.domainId, retired, '2026-11-14', { mentioned: false });
      await answer(site.domainId, retired, '2026-11-16', { mentioned: false });
      // From Done (12-01): 3 of 4 name, 1 of 4 cite.
      await answer(site.domainId, active, '2026-12-01', { mentioned: true, cited: true });
      await answer(site.domainId, active, '2026-12-05', { mentioned: true });
      await answer(site.domainId, retired, '2026-12-07', { mentioned: true });
      await answer(site.domainId, active, '2026-12-09', { mentioned: false });
      // Not counted by 3a, in both windows: no AI Overview shown, an empty answer.
      for (const runDate of ['2026-11-18', '2026-12-04']) {
        const noOverview = await answer(site.domainId, active, runDate, {
          mentioned: false,
          engine: 'aioverview',
        });
        await t.pool.query('UPDATE ai_tracking_runs SET aio_present = FALSE WHERE id = $1', [
          noOverview,
        ]);
        const empty = await answer(site.domainId, retired, runDate, {
          mentioned: false,
          engine: 'gemini',
        });
        await t.pool.query('UPDATE ai_tracking_runs SET empty_answer = TRUE WHERE id = $1', [
          empty,
        ]);
      }
      // Not counted: before the window, other prompts, other kinds, runs that are not done.
      await answer(site.domainId, active, '2026-11-02', { mentioned: true, cited: true });
      await answer(site.domainId, unrelated, '2026-12-03', { mentioned: true, cited: true });
      await answer(other.domainId, foreign, '2026-12-03', { mentioned: true, cited: true });
      await answer(site.domainId, active, '2026-12-11', {
        mentioned: true,
        kind: 'prove',
      });
      await answer(site.domainId, active, '2026-12-13', { mentioned: true, status: 'failed' });
      // After 28 days: not counted when `now` is later.
      await answer(site.domainId, active, '2026-12-30', { mentioned: true });

      const brief = {
        promptIds: [active, retired],
        placeKey: 'https://example.org/page',
        kind: 'article' as const,
        doneAt,
      };
      const out = await readSignal2(site.domainId, brief, now);
      expect(out.before).toEqual({ answers: 4, mentionedPct: 25, citedPct: 50 });
      expect(out.after).toEqual({ answers: 4, mentionedPct: 75, citedPct: 25 });

      const later = await readSignal2(site.domainId, brief, new Date('2027-01-10T10:00:00Z'));
      expect(later.after.answers).toBe(4);

      const none = await readSignal2(site.domainId, { ...brief, promptIds: [] }, now);
      expect(none.before).toEqual({ answers: 0, mentionedPct: null, citedPct: null });
      expect(none.after).toEqual({ answers: 0, mentionedPct: null, citedPct: null });
    });

    it('placeNamesYou counts cited and mentioned answers after Done', async () => {
      const { readSignal2 } = await import('../services/aiGaps/prove');
      const site = await t.site('placenames');
      const page = 'named-page';
      const placeKey = `https://${t.sourceHost}/${page}`;
      const run = (runDate: string, mentioned: boolean, slug = page) =>
        t.citedRun(site.domainId, slug, { runDate, mentioned, text: null });
      const counted = [
        await run('2026-12-03', true),
        await run('2026-12-06', true),
        // The same URL twice in one answer is one answer.
        await t.citedRun(site.domainId, page, {
          runDate: '2026-12-08',
          mentioned: true,
          text: null,
          extraPosition: true,
        }),
      ];
      const ignored = [
        // Cites the place but does not name you.
        await run('2026-12-04', false),
        // Names you but cites another page.
        await run('2026-12-05', true, 'other-page'),
        // Before Done.
        await run('2026-11-20', true),
      ];
      const ids = (
        await t.pool.query('SELECT prompt_id FROM ai_tracking_runs WHERE id = ANY($1::uuid[])', [
          [...counted, ...ignored],
        ])
      ).rows.map((r) => r.prompt_id as string);

      const brief = { promptIds: ids, placeKey, kind: 'article' as const, doneAt };
      expect((await readSignal2(site.domainId, brief, now)).placeNamesYou).toBe(3);
      expect(
        (await readSignal2(site.domainId, { ...brief, kind: 'own_site' }, now)).placeNamesYou,
      ).toBeNull();
    });

    it('placeNamesYou of a reply counts the answers that cite its thread, by thread key', async () => {
      const { readSignal2 } = await import('../services/aiGaps/prove');
      const site = await t.site('reply-names');
      const sub = `t${site.userId}`;
      const thread = `https://www.reddit.com/r/${sub}/comments/1abc2d/`;
      const promptId = await t.prompt(site.domainId);
      const cite = async (url: string, runDate: string, mentioned: boolean) => {
        const runId = await answer(site.domainId, promptId, runDate, { mentioned });
        const urlId = (
          await t.pool.query(
            `INSERT INTO ai_source_urls (url, host, first_label) VALUES ($1, 'www.reddit.com', 'l')
             ON CONFLICT (url) DO UPDATE SET host = EXCLUDED.host RETURNING id`,
            [url],
          )
        ).rows[0].id as string;
        await t.pool.query(
          'INSERT INTO ai_answer_sources (run_id, position, source_url_id) VALUES ($1, 1, $2)',
          [runId, urlId],
        );
      };
      try {
        // Counted: the thread with a slug, and the thread again with a comment, in 2 answers.
        await cite(`${thread}which_crm/`, '2026-12-03', true);
        await cite(
          `https://old.reddit.com/r/${sub}/comments/1abc2d/which_crm/kx9z1/`,
          '2026-12-05',
          true,
        );
        // Not counted: another thread with the same id prefix, no brand name, before Done.
        await cite(`https://www.reddit.com/r/${sub}/comments/1abc2dxx/other/`, '2026-12-06', true);
        await cite(`${thread}x/`, '2026-12-07', false);
        await cite(`${thread}y/`, '2026-11-20', true);
        const brief = {
          promptIds: [promptId],
          placeKey: thread,
          kind: 'listen_thread' as const,
          doneAt,
        };
        expect((await readSignal2(site.domainId, brief, now)).placeNamesYou).toBe(2);
      } finally {
        await t.pool.query('DELETE FROM ai_tracking_runs WHERE domain_id = $1', [site.domainId]);
        await t.pool.query(`DELETE FROM ai_source_urls WHERE url LIKE $1`, [`%/r/${sub}/%`]);
      }
    });

    it('getBrief of a done brief returns Prove, an open brief returns null', async () => {
      const { getBrief } = await import('../services/aiGaps/briefs');
      const site = await t.site('getbrief');
      const promptId = await t.prompt(site.domainId);
      await answer(site.domainId, promptId, '2026-11-20', { mentioned: false });
      await answer(site.domainId, promptId, '2026-12-03', { mentioned: true, cited: true });
      const insert = async (status: string, placeKey: string, doneOn: Date | null) =>
        (
          await t.pool.query(
            `INSERT INTO ai_briefs
               (domain_id, place_key, kind, prompt_ids, example_urls, content, status, done_at)
             VALUES ($1, $2, 'article', $3::uuid[], '{}', '{}', $4, $5) RETURNING id`,
            [site.domainId, placeKey, [promptId], status, doneOn],
          )
        ).rows[0].id as string;
      const doneId = await insert('done', 'https://p.example/done', doneAt);
      const openId = await insert('open', 'https://p.example/open', null);
      await t.pool.query(
        `INSERT INTO ai_brief_checks (brief_id, checked_on, named, http_status, impressions)
         VALUES ($1, '2026-12-08', FALSE, 200, NULL), ($1, '2026-12-15', TRUE, 200, NULL)`,
        [doneId],
      );

      expect((await getBrief(site.domainId, doneId, now))!.prove).toEqual({
        doneOn: '2026-12-01',
        endsOn: '2026-12-29',
        signal1: { state: 'named', checkedOn: '2026-12-15', impressions: null, score: null },
        signal2: {
          before: { answers: 1, mentionedPct: 0, citedPct: 0 },
          after: { answers: 1, mentionedPct: 100, citedPct: 100 },
          placeNamesYou: 0,
        },
      });
      expect((await getBrief(site.domainId, openId, now))!.prove).toBeNull();
    });

    it('checkBriefs stores one check a day, then closes a brief after 4 weeks', async () => {
      const { checkBriefs } = await import('../services/aiGaps/prove');
      const site = await t.site('checks');
      const make = async (placeKey: string, doneOn: Date) =>
        (
          await t.pool.query(
            `INSERT INTO ai_briefs
               (domain_id, place_key, kind, prompt_ids, example_urls, content, status, done_at)
             VALUES ($1, $2, 'article', '{}', '{}', '{}', 'done', $3) RETURNING id`,
            [site.domainId, placeKey, doneOn],
          )
        ).rows[0].id as string;
      const young = await make('https://young.example/a', new Date('2026-12-10T10:00:00Z'));
      const old = await make('https://old.example/a', new Date('2026-11-20T10:00:00Z'));
      const checksOf = async (id: string) =>
        (
          await t.pool.query(
            'SELECT checked_on::text AS day, named, http_status FROM ai_brief_checks WHERE brief_id = $1',
            [id],
          )
        ).rows;
      const statusOf = async (id: string) =>
        (await t.pool.query('SELECT status, closed_at FROM ai_briefs WHERE id = $1', [id])).rows[0];

      await checkBriefs(now);
      expect(await checksOf(young)).toEqual([
        { day: '2026-12-18', named: false, http_status: 200 },
      ]);
      expect(await checksOf(old)).toHaveLength(1);
      expect((await statusOf(young)).status).toBe('done');
      const closed = await statusOf(old);
      expect(closed.status).toBe('closed');
      expect(closed.closed_at.toISOString()).toBe(now.toISOString());

      // A second pass the same day adds nothing. The closed place is free again.
      await checkBriefs(now);
      expect(await checksOf(young)).toHaveLength(1);
      expect(await checksOf(old)).toHaveLength(1);
    });
  });
});
