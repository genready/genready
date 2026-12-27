import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { aiBriefs, aiGapBuilds, aiGapWeeks } from '@shared/schemas/aiGaps';
import { aiTrackingProfiles, aiTrackingWeekly } from '@shared/schemas/aiTracking';
import { clientSites } from '@shared/schemas/agency';
import { findings } from '@shared/schemas/findings';
import { siteAnalyses } from '@shared/schemas/domains';
import { weekStartOf } from '../services/aiTracking/analysis';
import { addDays } from '../services/aiTracking/schedule';
import { AgencyDb } from './helpers/agencyDb';
import { QueryClock, measureRoundTrip } from './helpers/queryClock';

/**
 * The client report of a client with 50 sites on a real database: the time,
 * the queries and the most connections that one build holds (the pool has 20
 * and serves every other request). Runs only with WP_DB_TESTS=1 against the e2e
 * test database in ~/.genready-e2e-db. Every row carries the run ID and goes in
 * afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 120_000;
const DAY = 86_400_000;

describe.skipIf(!RUN)(
  'client report of 50 sites on a real database',
  { timeout: TIMEOUT_MS },
  () => {
    const fixture = new AgencyDb();
    let db: (typeof import('../db'))['db'];
    let pool: (typeof import('../db'))['pool'];
    let m: typeof import('../ee/clientReport');
    let owner: Awaited<ReturnType<AgencyDb['owner']>>;

    const now = new Date();
    const ws = weekStartOf(now);

    const brief = (domainId: string, over: Partial<typeof aiBriefs.$inferInsert>) => ({
      domainId,
      placeKey: 'https://tracked.example.com/p1',
      kind: 'own_site',
      title: 'A brief',
      promptIds: [],
      exampleUrls: [],
      content: {
        kind: 'own_site',
        summary: 's',
        whyItMatters: 'w',
        questions: [],
        coveredByOthers: [],
        outline: [],
      },
      ...over,
    });

    const finding = (
      domainId: string,
      fingerprint: string,
      status: string,
      extra: Partial<typeof findings.$inferInsert> = {},
    ): typeof findings.$inferInsert => ({
      userId: owner.id,
      ownerKey: `domain:${domainId}`,
      fingerprint,
      targetKey: 'site',
      ruleId: 'content.filler.high',
      metric: 'Filler Words',
      category: 'content',
      severity: 'medium',
      status,
      ...extra,
    });

    const weekly = (
      domainId: string,
      week: number,
      answers: number,
      mentioned: number,
      extra: Partial<typeof aiTrackingWeekly.$inferInsert> = {},
    ): typeof aiTrackingWeekly.$inferInsert => ({
      domainId,
      weekStart: addDays(ws, week * 7),
      engine: 'all',
      branded: false,
      answers,
      mentioned,
      ...extra,
    });

    const scan = (
      domainId: string,
      overall: number,
      completedAt: Date,
    ): typeof siteAnalyses.$inferInsert => ({
      domainId,
      userId: owner.id,
      status: 'complete',
      aggregateScores: { overall },
      completedAt,
      createdAt: completedAt,
    });

    beforeAll(async () => {
      await fixture.open();
      ({ db, pool } = await import('../db'));
      m = await import('../ee/clientReport');
      owner = await fixture.owner('agency50');
    }, TIMEOUT_MS);

    afterAll(async () => {
      expect(await fixture.close()).toBe(0);
    }, TIMEOUT_MS);

    describe('50 sites', () => {
      it('builds the data in under 10 s, without the distance to the database, with a bounded number of queries', async () => {
        const client = await fixture.client(owner.id, 'Big client');
        const ids: string[] = [];
        for (let i = 0; i < 50; i += 1) ids.push(await fixture.site(owner.id));
        await db
          .insert(clientSites)
          .values(ids.map((domainId) => ({ domainId, clientId: client })));
        await db.insert(aiTrackingProfiles).values(
          ids.map((domainId) => ({
            domainId,
            status: 'active',
            schedule: 'mwf',
            slotMinute: 0,
            brandNames: ['Acme'],
            reviewedAt: now,
          })),
        );
        await db
          .insert(aiTrackingWeekly)
          .values(
            ids.flatMap((id) =>
              [-7, -6, -5, -4, -3, -2, -1, 0].flatMap((week) => [
                weekly(id, week, 100, 30, { lowPct: 20, highPct: 40 }),
                weekly(id, week, 25, 10, { engine: 'chatgpt' }),
                weekly(id, week, 25, 5, { engine: 'gemini' }),
              ]),
            ),
          );
        await db
          .insert(aiGapBuilds)
          .values(ids.map((domainId) => ({ domainId, weekStart: ws, builtAt: now, places: 1 })));
        await db.insert(aiGapWeeks).values(
          ids.map((domainId) => ({
            domainId,
            weekStart: ws,
            placeKey: `https://big.example.com/${domainId}`,
            kind: 'own_site',
            rank: 1,
            answers: 3,
            promptIds: [],
            exampleUrls: [],
            title: 'Place',
          })),
        );
        await db.insert(aiBriefs).values(
          ids.map((domainId) =>
            brief(domainId, {
              placeKey: `https://big.example.com/${domainId}`,
              status: 'done',
              doneAt: new Date(now.getTime() - 2 * DAY),
            }),
          ),
        );
        await db
          .insert(findings)
          .values(
            ids.map((id) =>
              finding(id, 'f-big', 'verified', { lastVerifiedAt: new Date(now.getTime() - DAY) }),
            ),
          );

        await db
          .insert(siteAnalyses)
          .values(
            ids.flatMap((id, i) => [
              scan(id, 40 + (i % 20), new Date(now.getTime() - 35 * DAY)),
              scan(id, 50 + (i % 20), new Date(now.getTime() - 2 * DAY)),
            ]),
          );

        // Count the queries and the most that run at the same time (each one holds a connection).
        const original = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
        const roundTrip = await measureRoundTrip(() => original('select 1'));
        const clock = new QueryClock();
        const queries = vi
          .spyOn(pool, 'query')
          .mockImplementation(((...args: unknown[]) =>
            clock.run(() => original(...args))) as never);
        const started = performance.now();
        const data = await m.buildClientReportData(owner.id, client, now);
        const ms = performance.now() - started;
        queries.mockRestore();
        const ownMs = clock.withoutDistance(ms, roundTrip);
        const { count: queryCount, peak } = clock;
        // eslint-disable-next-line no-console
        console.log(
          `[client report] 50 sites: ${Math.round(ms)} ms, ${Math.round(ownMs)} ms without round trips of ${roundTrip.toFixed(1)} ms, ${queryCount} queries, at most ${peak} at once`,
        );

        expect(data!.sites).toHaveLength(50);
        expect(data!.totals.visibility.current).toBe(30);
        expect(data!.totals.fixes).toBe(50);
        expect(data!.totals.openIssues).toBe(0);
        // The scores are 50 + (i % 20) now and 40 + (i % 20) then: the means are 58.5 and 48.5.
        expect(data!.totals.score).toEqual({
          current: 59,
          change: 10,
          comparedSites: 50,
          scoredSites: 50,
        });
        expect(
          data!.sites.every((s) => s.audit.fixedInPeriodTotal === 1 && s.audit.score !== null),
        ).toBe(true);
        expect(data!.sites.every((s) => s.gaps!.plans.length === 1 && s.gaps!.plans[0].prove)).toBe(
          true,
        );
        // Every query takes longer on a computer far from the database, and that is not the report.
        expect(ownMs).toBeLessThan(10_000);
        // The pool has 20 connections and serves every other request too: 2 builds at once hold
        // 12 at most (SITES_AT_A_TIME 2 x 3 in getGapList).
        expect(peak).toBeLessThanOrEqual(6);
        // Before the audit read this was 404: 1 findings read per site. The audit adds 2 reads for
        // all sites, so it is 356 now. The rest are the gap lists of the sites with tracking.
        expect(queryCount).toBeLessThanOrEqual(360);

        const versionStarted = performance.now();
        await m.clientReportVersion(owner.id, client, now);
        // eslint-disable-next-line no-console
        console.log(
          `[client report] version of 50 sites: ${Math.round(performance.now() - versionStarted)} ms`,
        );
      });
    });
  },
);
