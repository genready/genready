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

interface Run {
  pages: Page[];
  robotsTxt?: string | null;
}

async function siteRun({ pages, robotsTxt = null }: Run) {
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
    robotsTxt,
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

beforeEach(() => {
  fakeDb.reset();
  vi.mocked(fetchWithTimeout).mockImplementation(async () => new Response('', { status: 404 }));
});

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
