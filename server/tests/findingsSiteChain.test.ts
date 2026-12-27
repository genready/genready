import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Site runs from their page reports up to the stored findings, on the in-memory database. */
vi.mock('drizzle-orm', async () => ({
  ...(await vi.importActual<object>('drizzle-orm')),
  ...(await import('./helpers/fakeDrizzle')).fakeOperators,
}));
vi.mock('../db', async () => {
  const { fakeDb } = await import('./helpers/fakeDrizzle');
  const transaction = (run: (tx: typeof fakeDb) => unknown) => run(fakeDb);
  return { db: Object.assign(Object.create(fakeDb), { transaction }) };
});
vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { fetchRobotsTxt } from '../utils/crawlFetchers';
import { hostCache } from '../utils/hostCache';
import { findings } from '@shared/schemas/findings';
import { computeDomainIssues } from '../services/domainIssuesAggregator';
import { buildFixPlan } from '../services/fixPlanService';
import { projectFixPlan } from '../services/findings/project';
import { undecidedSiteFindings, uncheckedSiteRules } from '../services/findings/uncheckedRules';
import { recordScan } from '../services/findings/store';
import { moveTrainingRow } from '../services/findings/trainingRow';
import { verifyFindings } from '../services/findings/verifyService';
import { siteAnalyses } from '@shared/schemas/domains';
import type { SiteChecks } from '@shared/siteChecks';
import { siteTarget } from '../services/findings/fingerprint';
import { computeSiteChecks } from '../services/siteChecks';
import { pageBlockedByFirewall } from '@shared/firewallCheck';
import { fakeDb } from './helpers/fakeDrizzle';

const ORIGIN = 'https://example.com';

interface Page {
  path: string;
  botRefusal?: { status: number };
  blockedGenerativeAgents?: string[];
  markdown?: 'detected' | 'not_detected' | 'unknown';
  varyMissing?: boolean;
}

type Answer = () => Response;

interface Run {
  pages: Page[];
  /** The rules in robots.txt, or another answer. Without it the site has no file. */
  robotsTxt?: string | Answer;
  llmsTxt?: Answer;
  homepage?: Answer;
  /** An llms.txt at an address that only the homepage names. */
  docsLlmsTxt?: Answer;
}

const missing: Answer = () => new Response('', { status: 404 });
const challenge: Answer = () =>
  new Response('<!doctype html><title>Just a moment...</title>', { status: 403 });

/** The stored row of a complete run. Each one is a day after the one before. */
const storeRun = (siteChecks: SiteChecks) =>
  fakeDb.seed(siteAnalyses, {
    domainId: 'd1',
    status: 'complete',
    completedAt: new Date(Date.UTC(2026, 0, fakeDb.rows(siteAnalyses).length + 1)),
    siteChecks,
  });

async function siteRun({
  pages,
  robotsTxt = missing,
  llmsTxt = missing,
  homepage = () => new Response('<h1>Home</h1>'),
  docsLlmsTxt = missing,
}: Run) {
  hostCache.clear();
  const answers: Record<string, Answer> = {
    '/': homepage,
    '/docs/llms.txt': docsLlmsTxt,
    '/robots.txt': typeof robotsTxt === 'string' ? () => new Response(robotsTxt) : robotsTxt,
    '/llms.txt': llmsTxt,
  };
  vi.mocked(fetchWithTimeout).mockImplementation(async (url) =>
    (answers[new URL(String(url)).pathname] ?? missing)(),
  );
  const robots = await fetchRobotsTxt('example.com', ORIGIN);
  const reports = pages.map((page) => ({
    url: `${ORIGIN}${page.path}`,
    agentReadiness: page.markdown && {
      markdownNegotiation: {
        status: page.markdown,
        details: { source: null, reason: null, warnings: page.varyMissing ? ['vary_missing'] : [] },
      },
    },
    crawl: {
      botRefusal: page.botRefusal,
      wafAnalysis: { status: 'Pass' as const, message: '', verified: false },
      robotsAnalysis: {
        status: page.blockedGenerativeAgents ? 'Warn' : 'Pass',
        blockedGenerativeAgents: page.blockedGenerativeAgents ?? [],
        blockedTrainingAgents: [],
      },
    },
  }));
  const checks = await computeSiteChecks({
    hostname: 'example.com',
    robotsTxt: robots.content,
    robotsUnread: robots.status === 'error',
    discovered: [],
    pages: reports.map(({ url, crawl, agentReadiness }) => ({
      url,
      agentReadiness,
      pageType: 'informational',
      schemaTypesFound: [],
      wafBlocked: pageBlockedByFirewall(crawl),
    })),
  });
  const issues = computeDomainIssues(
    reports.map(({ url, crawl }, i) => ({
      id: `p${i}`,
      url,
      pageType: 'informational',
      status: 'complete',
      report: {
        id: `r${i}`,
        status: 'complete',
        url,
        deterministicData: { crawlability_analysis: crawl },
      },
    })),
  );
  const { actions } = buildFixPlan({ issues, checks, sections: null });
  const observed = projectFixPlan(actions, { origin: ORIGIN });
  const run = storeRun(checks);
  await moveTrainingRow({ userId: 'u1', domainId: 'd1', runId: String(run.id), origin: ORIGIN });
  const result = await recordScan({
    userId: 'u1',
    ownerKey: 'domain:d1',
    target: siteTarget(ORIGIN),
    observed,
    scope: 'site',
    uncheckedRules: uncheckedSiteRules(checks),
    undecided: undecidedSiteFindings(checks, ORIGIN),
  });
  // Each finding that the API returns can be ignored or marked as fixed by its id.
  const known = fakeDb.rows(findings).map((row) => row.fingerprint);
  expect(observed.map((f) => f.fingerprint).filter((fp) => !known.includes(fp))).toEqual([]);
  return { actions, checks, result, observed };
}

const statusOf = (ruleId: string) =>
  fakeDb
    .rows(findings)
    .filter((row) => row.ruleId === ruleId)
    .map((row) => row.status);

const ROBOTS = 'crawl.robots.ai_blocked';
const FIREWALL = 'crawl.firewall.blocks_ai';

beforeEach(() => fakeDb.reset());

describe('a firewall that blocks AI bots', () => {
  const refused: Page = { path: '/a', botRefusal: { status: 403 } };
  const BLOCK_ALL = 'User-agent: *\nDisallow: /';
  const blocked: Page = { path: '/b', blockedGenerativeAgents: ['OAI-SearchBot'] };

  it('gives a firewall action with its pages, and no robots.txt action', async () => {
    const { actions } = await siteRun({ pages: [refused, { path: '/b' }] });

    expect(actions.map((a) => a.metric)).not.toContain('AI Access Rules');
    expect(actions.find((a) => a.metric === 'Firewall')).toMatchObject({
      severity: 'critical',
      affectedPageCount: 1,
      verifyUrls: [`${ORIGIN}/a`],
      problem:
        'Your site refused our crawler (HTTP 403) and served the same page to a browser name.',
      fix: expect.stringContaining('firewall or CDN'),
    });
    expect(statusOf(FIREWALL)).toEqual(['open']);
    expect(statusOf(ROBOTS)).toEqual([]);
  });

  it('says both when robots.txt blocks too, and stores each finding one time', async () => {
    const { actions, result } = await siteRun({ pages: [refused, blocked], robotsTxt: BLOCK_ALL });

    expect(actions.map((a) => a.metric)).toEqual(
      expect.arrayContaining(['Firewall', 'AI Access Rules']),
    );
    // Two rows with one key in one INSERT ... ON CONFLICT make Postgres refuse the statement.
    const inserted = result.inserts.map((i) => i.fingerprint);
    expect(new Set(inserted).size).toBe(inserted.length);
    expect(result.inserts.find((i) => i.ruleId === ROBOTS)?.finding.severity).toBe('critical');
  });

  it('closes the robots.txt finding when the file is corrected, and keeps the firewall one', async () => {
    await siteRun({ pages: [refused, blocked], robotsTxt: BLOCK_ALL });
    const corrected = { pages: [refused, { path: '/b' }], robotsTxt: 'User-agent: *\nAllow: /' };

    await siteRun(corrected);
    expect(statusOf(ROBOTS)).toEqual(['verified']);
    expect(statusOf(FIREWALL)).toEqual(['open']);

    const again = await siteRun(corrected);
    expect(again.result.regressed).toEqual([]);
  });

  it('opens the robots.txt finding again for a real new block', async () => {
    await siteRun({ pages: [refused, blocked], robotsTxt: BLOCK_ALL });
    await siteRun({ pages: [refused, { path: '/b' }] });
    const { result } = await siteRun({ pages: [refused, blocked], robotsTxt: BLOCK_ALL });
    expect(result.regressed.map((f) => f.ruleId)).toEqual([ROBOTS]);
  });
});

describe('bot protection that answers for a site file', () => {
  const pages: Page[] = [{ path: '/a' }];
  const LLMS = 'discovery.llms_txt.malformed';

  it('keeps the robots.txt finding, and a real fix closes it', async () => {
    const blocked = { pages, robotsTxt: 'User-agent: PerplexityBot\nDisallow: /' };
    await siteRun(blocked);

    const unread = await siteRun({ pages, robotsTxt: challenge });
    expect(statusOf(ROBOTS)).toEqual(['open']);
    expect(unread.actions.map((a) => a.metric)).not.toContain('AI Access Rules');

    expect((await siteRun(blocked)).result.regressed).toEqual([]);
    await siteRun({ pages, robotsTxt: 'User-agent: *\nAllow: /' });
    expect(statusOf(ROBOTS)).toEqual(['verified']);
  });

  it('does not say that robots.txt has no AI usage preferences', async () => {
    const id = 'check-agent-aiusagepreferences';
    const first = await siteRun({ pages, robotsTxt: challenge });
    expect(first.actions.map((a) => a.id)).not.toContain(id);

    // An open finding stays open, and a good run then opens nothing new.
    await siteRun({ pages });
    const { result } = await siteRun({ pages, robotsTxt: challenge });
    expect(result.statusChanges.filter((c) => c.ruleId.startsWith('agent_readiness'))).toEqual([]);
    expect((await siteRun({ pages })).actions.map((a) => a.id)).toContain(id);
  });

  it('does not call llms.txt missing', async () => {
    const malformed = () => new Response('No heading here.');
    await siteRun({ pages, llmsTxt: malformed });
    await siteRun({ pages, llmsTxt: challenge });
    expect(statusOf(LLMS)).toEqual(['open']);
    expect(statusOf('discovery.llms_txt.missing')).toEqual([]);
  });
});

describe('a page that gave no answer on Markdown for agents', () => {
  const PARTIAL = 'agent_readiness.markdown.partial_coverage';
  const VARY = 'agent_readiness.markdown.vary_missing';
  const ADOPT = 'check-agent-markdownnegotiation';
  const yes = (path: string): Page => ({ path, markdown: 'detected' });
  const no = (path: string): Page => ({ path, markdown: 'not_detected' });
  const unknown = (path: string): Page => ({ path, markdown: 'unknown' });
  const adoptRow = () =>
    fakeDb
      .rows(findings)
      .filter((row) => row.fingerprint === adoptFingerprint)
      .map((row) => row.status);
  let adoptFingerprint = '';

  beforeEach(async () => {
    const { actions } = await siteRun({ pages: [no('/a')] });
    const action = actions.filter((a) => a.id === ADOPT);
    [{ fingerprint: adoptFingerprint }] = projectFixPlan(action, { origin: ORIGIN });
    fakeDb.reset();
  });

  it('keeps the coverage finding, and the next good run is no regression', async () => {
    await siteRun({ pages: [yes('/a'), no('/b')] });
    await siteRun({ pages: [yes('/a'), unknown('/b')] });
    expect(statusOf(PARTIAL)).toEqual(['open']);

    const { result } = await siteRun({ pages: [yes('/a'), no('/b')] });
    expect(result.regressed).toEqual([]);
  });

  it('closes the coverage finding after a real fix, and opens it for a real new gap', async () => {
    await siteRun({ pages: [yes('/a'), no('/b')] });
    await siteRun({ pages: [yes('/a'), yes('/b')] });
    expect(statusOf(PARTIAL)).toEqual(['verified']);
    const { result } = await siteRun({ pages: [yes('/a'), no('/b'), unknown('/c')] });
    expect(result.regressed.map((f) => f.ruleId)).toEqual([PARTIAL]);
  });

  it('keeps the Vary finding', async () => {
    await siteRun({ pages: [{ ...yes('/a'), varyMissing: true }, yes('/b')] });
    await siteRun({ pages: [unknown('/a'), yes('/b')] });
    expect(statusOf(VARY)).toEqual(['open']);
  });

  it('gives no action, and changes no finding, when no page answered', async () => {
    await siteRun({ pages: [no('/a')] });
    expect(adoptRow()).toEqual(['open']);
    const { actions } = await siteRun({ pages: [unknown('/a')] });
    expect(actions.filter((a) => /markdown/i.test(a.id))).toEqual([]);
    expect(actions.filter((a) => a.fix === '')).toEqual([]);
    expect(adoptRow()).toEqual(['open']);
  });

  it('does not say that the site has no markdown when the page that had it gave no answer', async () => {
    await siteRun({ pages: [yes('/a'), no('/b')] });
    const { actions } = await siteRun({ pages: [unknown('/a'), no('/b')] });
    expect(adoptRow()).toEqual([]);
    expect(statusOf(PARTIAL)).toEqual(['open']);
    expect(actions.map((a) => a.id)).not.toContain(ADOPT);

    await siteRun({ pages: [yes('/a'), yes('/b')] });
    expect(statusOf(PARTIAL)).toEqual(['verified']);
  });

  const several = (n: number, page: (path: string) => Page, name = 'p') =>
    Array.from({ length: n }, (_, i) => page(`/${name}${i}`));

  it.each([
    [19, 1, 'verified'],
    [18, 1, 'open'],
    [38, 2, 'verified'],
    [37, 2, 'open'],
  ])(
    'with %i pages that answered and %i that did not, a real fix is %s',
    async (answered, silent, status) => {
      await siteRun({ pages: [...several(answered, yes), no('/x')] });
      await siteRun({ pages: [...several(answered, yes), ...several(silent, unknown, 'u')] });
      expect(statusOf(PARTIAL)).toEqual([status]);
    },
  );

  it('decides from 19 of 20 pages that the site has no markdown, and names those pages', async () => {
    const { actions } = await siteRun({ pages: [...several(19, no), unknown('/u')] });
    expect(actions.find((a) => a.id === ADOPT)?.problem).toBe(
      'The 19 pages that we could check do not send a markdown version.',
    );
    expect(adoptRow()).toEqual(['open']);
  });

  it('closes the finding of a site without markdown as soon as one page sends it', async () => {
    await siteRun({ pages: [no('/a'), no('/b')] });
    await siteRun({ pages: [yes('/a'), unknown('/b')] });
    expect(adoptRow()).toEqual(['verified']);
  });
});

describe('an llms.txt at another address', () => {
  const MISSING = 'discovery.llms_txt.missing';
  const pages: Page[] = [{ path: '/a' }];
  const site = {
    pages,
    homepage: () => new Response('<link rel="describedby" href="/docs/llms.txt">'),
    docsLlmsTxt: () => new Response('# Site\n\n> A shop.\n\n## Pages\n\n- [A](/a): A page'),
  };
  const down: Answer = () => {
    throw new Error('Request timeout');
  };

  it('is not missing when the homepage could not be read', async () => {
    const { actions } = await siteRun({ ...site, homepage: down });
    expect(actions.map((a) => a.metric)).not.toContain('LLMs.txt');
    expect(statusOf(MISSING)).toEqual([]);
  });

  it('keeps the finding of a missing file, and a real fix closes it', async () => {
    await siteRun({ pages });
    expect(statusOf(MISSING)).toEqual(['open']);
    await siteRun({ pages, homepage: down });
    expect(statusOf(MISSING)).toEqual(['open']);
    await siteRun(site);
    expect(statusOf(MISSING)).toEqual(['verified']);
    expect((await siteRun({ pages })).result.regressed.map((f) => f.ruleId)).toEqual([MISSING]);
  });
});

describe('a robots.txt finding from before version 2 of its rule', () => {
  const allowed = { pages: [{ path: '/a' }], robotsTxt: 'User-agent: *\nAllow: /' };
  const blocked = { pages: [{ path: '/a' }], robotsTxt: 'User-agent: *\nDisallow: /' };
  const verifiedAt = new Date('2026-12-01T00:00:00Z');
  const row = () => fakeDb.rows(findings).find((r) => r.ruleId === ROBOTS)!;

  beforeEach(async () => {
    await siteRun(blocked);
    Object.assign(row(), {
      status: 'verified',
      lastVerifiedAt: verifiedAt,
      verifiedRuleVersion: 1,
    });
  });

  it('gets the new version from a run that finds it fixed, without an event or a new fix date', async () => {
    const { result } = await siteRun(allowed);
    expect(result.events.filter((e) => e.ruleId === ROBOTS)).toEqual([]);
    expect(row()).toMatchObject({
      status: 'verified',
      verifiedRuleVersion: 2,
      lastVerifiedAt: verifiedAt,
    });

    const next = await siteRun(blocked);
    expect(next.result.alertable.map((f) => f.ruleId)).toEqual([ROBOTS]);
  });

  it('keeps the old version when the run has no answer, or finds the block', async () => {
    await siteRun({ ...allowed, robotsTxt: challenge });
    expect(row()).toMatchObject({ status: 'verified', verifiedRuleVersion: 1 });

    const { result } = await siteRun(blocked);
    expect(result.regressed.map((f) => f.ruleId)).toEqual([ROBOTS]);
    expect(result.alertable).toEqual([]);
  });
});

describe('a robots.txt that blocks training crawlers', () => {
  const pages: Page[] = [{ path: '/a' }, { path: '/b' }, { path: '/c' }];
  const TRAINING = 'User-agent: GPTBot\nUser-agent: CCBot\nDisallow: /';
  const EVERYTHING = 'User-agent: *\nDisallow: /';
  const NOTHING = 'User-agent: *\nAllow: /';
  const CHOICE = 'crawl.robots.training_blocked';
  const rowsOf = (ruleId: string) => fakeDb.rows(findings).filter((r) => r.ruleId === ruleId);

  /** A site as the scans from before this rule left it: one critical row for all bots. */
  async function oldSite(robotsTxt: string, status: string) {
    await siteRun({ pages, robotsTxt: EVERYTHING });
    const [row] = rowsOf(ROBOTS);
    const { checks } = await siteRun({ pages, robotsTxt });
    fakeDb.reset();
    storeRun(checks);
    return fakeDb.seed(findings, { ...row, status, severity: 'critical' });
  }

  it('is a choice of the owner that no agent may act on', async () => {
    const { actions, observed } = await siteRun({ pages, robotsTxt: TRAINING });
    expect(actions.filter((a) => a.metric === 'AI Access Rules')).toEqual([
      expect.objectContaining({
        id: 'check-ai-training-access',
        severity: 'low',
        impactTier: 'low',
        title: 'robots.txt keeps AI training crawlers out (3 pages)',
        problem:
          'robots.txt blocks GPTBot, CCBot from parts of the site. That is a choice about AI training. It does not stop AI search from reading or citing your pages.',
        fix: 'Nothing to fix. Keep these rules if this is your choice.',
      }),
    ]);
    expect(rowsOf(ROBOTS)).toEqual([]);
    expect(rowsOf(CHOICE)).toEqual([expect.objectContaining({ status: 'open', severity: 'low' })]);

    const finding = observed.find((f) => f.ruleId === CHOICE)!;
    expect(finding.agentPolicy).toBe('report_only');
    const [verified] = await verifyFindings([finding], { fetchResource: vi.fn() });
    expect(verified).toMatchObject({ status: 'unverifiable', checks: [] });
    expect(verified.reason).toBe(
      'Blocking AI training crawlers is a choice of the site owner. There is nothing to fix or to check.',
    );
  });

  it('counts for each kind only the pages that its bots cannot read', async () => {
    const robotsTxt = 'User-agent: OAI-SearchBot\nDisallow: /b\n\nUser-agent: GPTBot\nDisallow: /';
    const { actions, checks } = await siteRun({ pages, robotsTxt });
    const find = (id: string) => actions.find((a) => a.id === id);
    expect(find('check-ai-access')).toMatchObject({
      severity: 'critical',
      affectedPageCount: 1,
      title: 'Unblock AI search bots in robots.txt (1 page)',
      problem:
        'robots.txt blocks OAI-SearchBot from parts of the site. A bot that follows robots.txt does not read those pages.',
      fix: 'Remove or narrow the Disallow rules for OAI-SearchBot in robots.txt so AI search engines can read and cite these pages.',
    });
    expect(find('check-ai-training-access')?.affectedPageCount).toBe(3);

    // A run from before the field: the bot with the most blocked pages decides.
    const old = structuredClone(checks);
    if ('bots' in old.aiAccess) delete old.aiAccess.searchBlockedPages;
    const plan = buildFixPlan({ issues: [], checks: old, sections: null });
    expect(plan.actions.find((a) => a.id === 'check-ai-access')?.affectedPageCount).toBe(1);
  });

  // "regressed" would tell an agent that something undid a fix.
  it.each([
    ['open', 'open'],
    ['fixed_pending', 'open'],
    ['regressed', 'open'],
  ])(
    'turns an old critical row that is %s into the choice that is %s, and calls nothing fixed',
    async (status, after) => {
      const { id } = await oldSite(TRAINING, status);
      const { result } = await siteRun({ pages, robotsTxt: TRAINING });
      expect(rowsOf(ROBOTS)).toEqual([]);
      expect(rowsOf(CHOICE)).toEqual([expect.objectContaining({ id, severity: 'low' })]);
      expect(statusOf(CHOICE)).toEqual([after]);
      expect(result.events.filter((e) => e.to === 'verified' || e.type === 'opened')).toEqual(
        result.events.filter((e) => ![ROBOTS, CHOICE].includes(e.ruleId)),
      );
      expect(result.alertable).toEqual([]);
    },
  );

  it('keeps an ignored choice ignored, and still opens a later block of AI search', async () => {
    await oldSite(TRAINING, 'ignored');
    await siteRun({ pages, robotsTxt: TRAINING });
    expect(statusOf(CHOICE)).toEqual(['ignored']);
    expect(statusOf(ROBOTS)).toEqual([]);

    await siteRun({ pages, robotsTxt: EVERYTHING });
    expect(statusOf(CHOICE)).toEqual(['ignored']);
    expect(rowsOf(ROBOTS)).toEqual([
      expect.objectContaining({ status: 'open', severity: 'critical' }),
    ]);
  });

  it('opens a block of AI search also when it comes with the first scan after an ignored choice', async () => {
    await oldSite(TRAINING, 'ignored');
    await siteRun({ pages, robotsTxt: EVERYTHING });
    expect(statusOf(ROBOTS)).toEqual(['open']);
    expect(statusOf(CHOICE)).toEqual(['ignored']);
  });

  it('keeps the old row of a site that blocks both kinds, and closes it after a real fix', async () => {
    const { id } = await oldSite(EVERYTHING, 'open');
    const first = await siteRun({ pages, robotsTxt: EVERYTHING });
    expect(rowsOf(ROBOTS)).toEqual([
      expect.objectContaining({ id, status: 'open', severity: 'critical' }),
    ]);
    expect(statusOf(CHOICE)).toEqual(['open']);
    expect(first.result.alertable).toEqual([]);

    await siteRun({ pages, robotsTxt: TRAINING });
    expect(statusOf(ROBOTS)).toEqual(['verified']);
    expect(statusOf(CHOICE)).toEqual(['open']);
  });

  it('is no regression when the owner blocks training again', async () => {
    await siteRun({ pages, robotsTxt: TRAINING });
    await siteRun({ pages, robotsTxt: NOTHING });
    const { result } = await siteRun({ pages, robotsTxt: TRAINING });
    expect(result.regressed.map((f) => f.ruleId)).not.toContain(CHOICE);
    expect(statusOf(CHOICE)).toEqual(['open']);
  });
});
