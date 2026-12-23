import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type express from 'express';
import { randomUUID } from 'node:crypto';
import { clientSites } from '@shared/schemas/agency';
import { siteAnalyses } from '@shared/schemas/domains';
import { findings } from '@shared/schemas/findings';
import { AgencyDb } from './helpers/agencyDb';
import { agencyTestApp } from './helpers/agencyTestApp';

/**
 * The audit summary of a site on a real database (phase 3e follow-up): the
 * findings and the scores of many sites in at most 2 reads, the score change
 * against the newest scan that is 28 days old or older, and the client portal
 * answers with it. Runs only with WP_DB_TESTS=1 against the e2e test database
 * in ~/.genready-e2e-db. Never prints the URL. Every row carries the run ID
 * and goes in afterAll.
 */
const RUN = process.env.WP_DB_TESTS === '1';
const TIMEOUT_MS = 120_000;
const DAY = 86_400_000;

describe.skipIf(!RUN)('audit summary on a real database', { timeout: TIMEOUT_MS }, () => {
  const fixture = new AgencyDb();
  let app: express.Express;
  let db: (typeof import('../db'))['db'];
  let pool: (typeof import('../db'))['pool'];
  let m: typeof import('../ee/auditSummary');
  let owner: Awaited<ReturnType<AgencyDb['owner']>>;
  let other: Awaited<ReturnType<AgencyDb['owner']>>;
  let clientA: string;
  let clientB: string;
  let rich: string;
  let young: string;
  let bare: string;
  let siteOfB: string;
  let foreign: string;
  let cookie: string;

  const now = new Date();
  const daysAgo = (n: number) => new Date(now.getTime() - n * DAY);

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

  const scan = (
    domainId: string,
    overall: number | null,
    completedAt: Date | null,
    extra: Partial<typeof siteAnalyses.$inferInsert> = {},
  ): typeof siteAnalyses.$inferInsert => ({
    domainId,
    userId: owner.id,
    status: 'complete',
    aggregateScores: overall === null ? null : { overall },
    completedAt,
    createdAt: completedAt ?? now,
    ...extra,
  });

  /** The queries that a call makes, and the most that run at the same time. */
  async function measure<T>(run: () => Promise<T>): Promise<{ value: T; queries: number }> {
    const original = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
    let queries = 0;
    const spy = vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
      queries += 1;
      return original(...args);
    }) as never);
    try {
      return { value: await run(), queries };
    } finally {
      spy.mockRestore();
    }
  }

  beforeAll(async () => {
    await fixture.open();
    ({ db, pool } = await import('../db'));
    m = await import('../ee/auditSummary');
    owner = await fixture.owner('agency25');
    other = await fixture.owner('agency25');
    clientA = await fixture.client(owner.id, 'Audit client A');
    clientB = await fixture.client(owner.id, 'Audit client B');
    rich = await fixture.site(owner.id);
    young = await fixture.site(owner.id);
    bare = await fixture.site(owner.id);
    siteOfB = await fixture.site(owner.id);
    foreign = await fixture.site(other.id);
    await db.insert(clientSites).values([
      { domainId: rich, clientId: clientA },
      { domainId: young, clientId: clientA },
      { domainId: bare, clientId: clientA },
      { domainId: siteOfB, clientId: clientB },
    ]);

    await db.insert(siteAnalyses).values([
      scan(rich, 50, daysAgo(60)),
      scan(rich, 60, daysAgo(40)),
      scan(rich, 66, daysAgo(29.5)), // the newest before the start of the UTC day 28 days ago
      scan(rich, 70, daysAgo(27)), // too young
      scan(rich, 90, daysAgo(35), { status: 'failed' }), // not complete
      scan(rich, 80, null), // no finish time
      scan(rich, 88, daysAgo(1)), // the newest: the score now
      scan(young, 55, daysAgo(10)),
      // A scan that belongs to another owner never counts, even for this domain id.
      scan(rich, 1, daysAgo(35), { userId: other.id }),
    ]);

    await db.insert(findings).values([
      finding(rich, 'a', 'open', { severity: 'critical', category: 'crawlability', ruleId: 'x.a' }),
      finding(rich, 'b', 'fixed_pending', { severity: 'high' }),
      finding(rich, 'c', 'regressed', {
        category: 'agent_readiness',
        regressedAt: daysAgo(2),
        lastVerifiedAt: daysAgo(5),
      }),
      finding(rich, 'd', 'ignored', { severity: 'critical' }),
      finding(rich, 'e', 'verified', { lastVerifiedAt: daysAgo(3) }),
      finding(rich, 'f', 'verified', { lastVerifiedAt: daysAgo(90) }),
      finding(young, 'g', 'open', { severity: 'low', category: 'discovery' }),
      finding(foreign, 'h', 'open', { userId: other.id }),
    ]);

    cookie = await fixture.cookie(await fixture.clientUser(owner.id, clientA));
    const { eeRouter } = await import('../ee/router');
    app = await agencyTestApp((a) => {
      a.use(eeRouter);
    });
  }, TIMEOUT_MS);

  afterAll(async () => {
    expect(await fixture.close()).toBe(0);
  }, TIMEOUT_MS);

  it('reads the findings and the scores of the sites in 2 queries', async () => {
    const { value, queries } = await measure(() =>
      m.readAuditSummaries(owner.id, [rich, young, bare], now),
    );
    expect(queries).toBeLessThanOrEqual(2);
    expect([...value.keys()].sort()).toEqual([rich, young, bare].sort());
  });

  it('reads 50 sites in the same 2 queries', async () => {
    const ids = [rich, young, bare];
    for (let i = 0; i < 47; i += 1) ids.push(await fixture.site(owner.id));
    const { value, queries } = await measure(() => m.readAuditSummaries(owner.id, ids, now));
    expect(queries).toBeLessThanOrEqual(2);
    expect(value.size).toBe(50);
  });

  it('counts every verified finding in SQL, also when the period holds fewer of them', async () => {
    const mostlyOld = await fixture.site(owner.id);
    const onlyOld = await fixture.site(owner.id);
    await db
      .insert(findings)
      .values([
        finding(mostlyOld, 'n1', 'verified', { lastVerifiedAt: daysAgo(2) }),
        ...[40, 50, 60, 70, 80].map((d, i) =>
          finding(mostlyOld, `o${i}`, 'verified', { lastVerifiedAt: daysAgo(d) }),
        ),
        ...[40, 50, 60].map((d, i) =>
          finding(onlyOld, `q${i}`, 'verified', { lastVerifiedAt: daysAgo(d) }),
        ),
        finding(onlyOld, 'q-null', 'verified'),
      ]);
    const { value, queries } = await measure(() =>
      m.readAuditSummaries(owner.id, [mostlyOld, onlyOld, rich], now),
    );
    expect(queries).toBeLessThanOrEqual(2);
    expect(value.get(mostlyOld)).toMatchObject({ fixedSinceStart: 6, fixedInPeriodTotal: 1 });
    // No row of this site is in the period, and the count still holds.
    expect(value.get(onlyOld)).toMatchObject({
      fixedSinceStart: 4,
      fixedInPeriodTotal: 0,
      fixedInPeriod: [],
    });
    expect(value.get(rich)!.fixedSinceStart).toBe(2);
  });

  it('counts distinct pages, and says site-wide for a site or template finding', async () => {
    const site = await fixture.site(owner.id);
    const at = (fp: string, status: string, extra: Partial<typeof findings.$inferInsert>) =>
      finding(site, fp, status, extra);
    await db.insert(findings).values([
      at('p1', 'open', { ruleId: 'r.pages', primaryUrl: 'https://x.test/a', targetKey: 'page:a' }),
      at('p2', 'open', { ruleId: 'r.pages', primaryUrl: 'https://x.test/a', targetKey: 'page:a2' }),
      at('p3', 'open', { ruleId: 'r.pages', primaryUrl: 'https://x.test/b', targetKey: 'page:b' }),
      at('s1', 'open', { ruleId: 'r.site', scopeLevel: 'site' }),
      at('t1', 'open', { ruleId: 'r.site', scopeLevel: 'template', targetKey: 'site2' }),
      at('f1', 'verified', {
        ruleId: 'r.fixed',
        scopeLevel: 'site',
        lastVerifiedAt: daysAgo(2),
      }),
      at('g1', 'regressed', {
        ruleId: 'r.pages',
        primaryUrl: 'https://x.test/c',
        targetKey: 'page:c',
        regressedAt: daysAgo(1),
      }),
    ]);
    const s = (await m.readAuditSummaries(owner.id, [site], now)).get(site)!;
    expect(Object.fromEntries(s.topOpen.map((i) => [i.ruleId, i.pages]))).toEqual({
      'r.pages': 3,
      'r.site': null,
    });
    expect(s.fixedInPeriod.map((f) => [f.ruleId, f.pages])).toEqual([['r.fixed', null]]);
    expect(s.regressions.map((r) => [r.ruleId, r.pages])).toEqual([['r.pages', 1]]);
    expect(s.regressionsOpen).toBe(1);
  });

  it('reads nothing for no sites', async () => {
    const { value, queries } = await measure(() => m.readAuditSummaries(owner.id, [], now));
    expect(queries).toBe(0);
    expect(value.size).toBe(0);
  });

  it('gives the score now, and the score of the newest scan at or before 28 days ago', async () => {
    const s = (await m.readAuditSummaries(owner.id, [rich], now)).get(rich)!;
    expect(s.score).toBe(88);
    expect(s.scoreThen).toBe(66);
    expect(s.scoreThenAt).toBe(daysAgo(29.5).toISOString().slice(0, 10));
  });

  it('gives no earlier score when the only scan is younger than 28 days', async () => {
    const s = (await m.readAuditSummaries(owner.id, [young], now)).get(young)!;
    expect(s.score).toBe(55);
    expect(s.scoreThen).toBeNull();
    expect(s.scoreThenAt).toBeNull();
  });

  it('gives a site with no scan and no findings a null score and zero counts', async () => {
    const s = (await m.readAuditSummaries(owner.id, [bare], now)).get(bare)!;
    expect(s).toMatchObject({
      score: null,
      scoreThen: null,
      open: 0,
      fixedSinceStart: 0,
      topOpen: [],
      fixedInPeriod: [],
      fixedInPeriodTotal: 0,
      regressions: [],
      regressionsOpen: 0,
    });
  });

  it('counts the findings of each site and no finding of another owner', async () => {
    const all = await m.readAuditSummaries(owner.id, [rich, young, foreign], now);
    const s = all.get(rich)!;
    expect(s.open).toBe(3);
    expect(s.bySeverity).toEqual({ critical: 1, high: 1, medium: 1, low: 0 });
    expect(s.byCategory).toEqual({ content: 1, crawlability: 1, discovery: 0, agent_readiness: 1 });
    // 'b' (high) and 'c' (medium) share a rule: one entry, the higher severity, 2 pages.
    expect(s.topOpen.map((i) => [i.ruleId, i.severity, i.pages])).toEqual([
      ['x.a', 'critical', 1],
      ['content.filler.high', 'high', 2],
    ]);
    expect(s.fixedSinceStart).toBe(2);
    expect(s.fixedInPeriod).toHaveLength(1);
    expect(s.fixedInPeriod[0]).toMatchObject({ pages: 1 });
    expect(s.fixedInPeriodTotal).toBe(1);
    expect(s.regressions).toHaveLength(1);
    expect(s.regressionsOpen).toBe(1);
    expect(all.get(young)!.open).toBe(1);
    // A site of another owner has an entry with empty values: the scope is the owner.
    expect(all.get(foreign)!.open).toBe(0);
    expect(all.get(foreign)!.score).toBeNull();
  });

  describe('the portal', () => {
    const get = (path: string) => request(app).get(path).set('Cookie', cookie);

    it('answers the audit summary for a site of the client, and no fix text', async () => {
      const res = await get(`/api/ee/client/sites/${rich}`);
      expect(res.status).toBe(200);
      expect(res.body.audit).toMatchObject({
        score: 88,
        scoreThen: 66,
        open: 3,
        fixedSinceStart: 2,
      });
      expect(res.body.site.score).toBe(88);
      expect(Object.keys(res.body.audit).sort()).toEqual(
        [
          'bySeverity',
          'byCategory',
          'fixedInPeriod',
          'fixedInPeriodMore',
          'fixedInPeriodTotal',
          'fixedSinceStart',
          'open',
          'regressions',
          'regressionsOpen',
          'score',
          'scoreThen',
          'scoreThenAt',
          'topOpen',
        ].sort(),
      );
      expect(JSON.stringify(res.body)).not.toMatch(
        /"(fix|fixes|fixText|fixSteps|howToFix|steps|remediation|recommendation)":/i,
      );
    });

    it('answers the same 404 for a site of another client and for a random id', async () => {
      for (const id of [siteOfB, foreign, randomUUID()]) {
        const res = await get(`/api/ee/client/sites/${id}`);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({
          code: 'NOT_FOUND',
          message: 'This site is not shared with you.',
        });
      }
    });

    it('adds the open issues and the fixes of the period to each site of the home', async () => {
      const res = await get('/api/ee/client');
      expect(res.status).toBe(200);
      const sites = res.body.sites as { domainId: string; open: number; fixedInPeriod: number }[];
      const byId = new Map(sites.map((s) => [s.domainId, s]));
      expect(byId.get(rich)).toMatchObject({ open: 3, fixedInPeriod: 1 });
      expect(byId.get(young)).toMatchObject({ open: 1, fixedInPeriod: 0 });
      expect(byId.get(bare)).toMatchObject({ open: 0, fixedInPeriod: 0, score: null });
    });

    it('keeps the home at the same number of queries for 3 sites and for 8', async () => {
      const { listClientSites } = await import('../ee/clientPortal');
      const account = { clientId: clientA, ownerId: owner.id } as never;
      const few = await measure(() => listClientSites(account));
      for (let i = 0; i < 5; i += 1) {
        const id = await fixture.site(owner.id);
        await db.insert(clientSites).values({ domainId: id, clientId: clientA });
      }
      const many = await measure(() => listClientSites(account));
      expect(few.value).toHaveLength(3);
      expect(many.value).toHaveLength(8);
      expect(many.queries).toBe(few.queries);
    });
  });
});
