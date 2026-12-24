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
import { uncheckedSiteRules } from '../services/findings/uncheckedRules';
import { recordScan } from '../services/findings/store';
import { siteTarget } from '../services/findings/fingerprint';
import { computeSiteChecks } from '../services/siteChecks';
import { pageBlockedByFirewall } from '@shared/firewallCheck';
import { fakeDb } from './helpers/fakeDrizzle';

const ORIGIN = 'https://example.com';

interface Page {
  path: string;
  botRefusal?: { status: number };
  blockedGenerativeAgents?: string[];
}

type Answer = () => Response;

interface Run {
  pages: Page[];
  /** The rules in robots.txt, or another answer. Without it the site has no file. */
  robotsTxt?: string | Answer;
  llmsTxt?: Answer;
}

const missing: Answer = () => new Response('', { status: 404 });
const challenge: Answer = () =>
  new Response('<!doctype html><title>Just a moment...</title>', { status: 403 });

async function siteRun({ pages, robotsTxt = missing, llmsTxt = missing }: Run) {
  hostCache.clear();
  const answers: Record<string, Answer> = {
    '/': () => new Response('<h1>Home</h1>'),
    '/robots.txt': typeof robotsTxt === 'string' ? () => new Response(robotsTxt) : robotsTxt,
    '/llms.txt': llmsTxt,
  };
  vi.mocked(fetchWithTimeout).mockImplementation(async (url) =>
    (answers[new URL(String(url)).pathname] ?? missing)(),
  );
  const robots = await fetchRobotsTxt('example.com', ORIGIN);
  const reports = pages.map((page) => ({
    url: `${ORIGIN}${page.path}`,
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
    pages: reports.map(({ url, crawl }) => ({
      url,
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
      report: { id: `r${i}`, url, deterministicData: { crawlability_analysis: crawl } },
    })),
  );
  const { actions } = buildFixPlan({ issues, checks, sections: null });
  const result = await recordScan({
    userId: 'u1',
    ownerKey: 'domain:d1',
    target: siteTarget(ORIGIN),
    observed: projectFixPlan(actions, { origin: ORIGIN }),
    scope: 'site',
    uncheckedRules: uncheckedSiteRules(checks),
  });
  return { actions, checks, result };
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
    const blocked = { pages, robotsTxt: 'User-agent: GPTBot\nDisallow: /' };
    await siteRun(blocked);

    const unread = await siteRun({ pages, robotsTxt: challenge });
    expect(statusOf(ROBOTS)).toEqual(['open']);
    expect(unread.actions.map((a) => a.metric)).not.toContain('AI Access Rules');

    expect((await siteRun(blocked)).result.regressed).toEqual([]);
    await siteRun({ pages, robotsTxt: 'User-agent: *\nAllow: /' });
    expect(statusOf(ROBOTS)).toEqual(['verified']);
  });

  it('does not call llms.txt missing', async () => {
    const malformed = () => new Response('No heading here.');
    await siteRun({ pages, llmsTxt: malformed });
    await siteRun({ pages, llmsTxt: challenge });
    expect(statusOf(LLMS)).toEqual(['open']);
    expect(statusOf('discovery.llms_txt.missing')).toEqual([]);
  });
});
