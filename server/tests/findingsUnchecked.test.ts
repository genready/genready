import { describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));

import type { SiteChecks } from '@shared/siteChecks';
import { RULES } from '@shared/findings/rules';
import { AI_USAGE_KEY, AGENT_STANDARDS } from '../services/siteChecks/agentStandards';
import { buildFixPlan } from '../services/fixPlanService';
import { projectFixPlan } from '../services/findings/project';
import { uncheckedReportRules, uncheckedSiteRules } from '../services/findings/uncheckedRules';

const ERROR = { status: 'error' } as const;
const NONE = { version: 1, computedAt: '', ...allError() } as SiteChecks;

function allError() {
  return { llmsTxt: ERROR, aiAccess: ERROR, schemaConsistency: ERROR, agentStandards: ERROR };
}

const llms = (over: object) => ({
  status: 'warn',
  present: true,
  fullVariantPresent: false,
  listedCount: 1,
  matchedCount: 1,
  topPagesMissing: ['https://x.com/'],
  staleEntries: [],
  conformance: { level: 'malformed', findings: [{ code: 'a', severity: 'fail', message: 'm' }] },
  ...over,
});
const access = (over: object = {}) => ({
  status: 'fail',
  robotsFound: true,
  bots: [{ bot: 'GPTBot', fullyBlocked: true, blockedSections: [] }],
  totalBlockedPages: 1,
  ...over,
});
const standards = (robotsRead = true) => ({
  status: 'warn',
  detectedCount: 0,
  totalCount: 8,
  standards: AGENT_STANDARDS.map((s) => ({
    ...s,
    detected: s.key === 'markdownNegotiation',
    ...(s.key === 'markdownNegotiation'
      ? {
          coverage: {
            checkedPages: 2,
            servedPages: 1,
            failingPages: [],
            failingPagesTotal: 1,
            varyMissingPages: [],
            varyMissingTotal: 1,
          },
        }
      : {}),
    ...(s.key === AI_USAGE_KEY && robotsRead
      ? { aiUsageIssues: [{ code: 'bad_value', severity: 'error', line: 1 }] }
      : {}),
  })),
});

/** A result of each check that gives every finding the check can give. */
const FAILING = {
  llmsTxt: [llms({}), llms({ present: false })],
  aiAccess: [access()],
  schemaConsistency: [
    {
      status: 'warn',
      gaps: [
        {
          pageType: 'blog',
          expectedType: 'Article',
          withCount: 1,
          missingCount: 1,
          missingUrls: [],
        },
      ],
    },
  ],
  agentStandards: [standards()],
};

describe('uncheckedSiteRules', () => {
  it.each(Object.entries(FAILING))('covers every rule that %s can raise', (check, results) => {
    const unchecked = uncheckedSiteRules(NONE);
    for (const result of results) {
      const checks = { ...NONE, [check]: result } as SiteChecks;
      const raised = projectFixPlan(buildFixPlan({ issues: [], checks, sections: null }).actions, {
        origin: 'https://x.com',
      }).map((f) => f.ruleId);
      expect(raised.length).toBeGreaterThan(0);
      for (const rule of raised) {
        expect(RULES[rule]).toBeDefined();
        expect(unchecked).toContain(rule);
        expect(uncheckedSiteRules(checks)).not.toContain(rule);
      }
    }
  });

  it('covers all of them for a run with no site checks', () => {
    expect(uncheckedSiteRules(null)).toEqual(uncheckedSiteRules(NONE));
  });

  it('gives none for a run where every check has an answer', () => {
    const checks = {
      ...NONE,
      llmsTxt: llms({}),
      aiAccess: access(),
      schemaConsistency: { status: 'pass', gaps: [] },
      agentStandards: standards(),
    } as unknown as SiteChecks;
    expect([...uncheckedSiteRules(checks)]).toEqual([]);
  });

  it('leaves the Content-Signal rules open when robots.txt could not be read', () => {
    const base = { ...NONE, agentStandards: standards(false) };
    const unread = uncheckedSiteRules(base as unknown as SiteChecks);
    expect(unread).toContain('agent_readiness.content_signal.invalid');
    expect(unread).toContain('agent_readiness.content_signal.missing');
    const missing = { ...base, aiAccess: access({ robotsFound: false, bots: [] }) };
    expect(uncheckedSiteRules(missing as unknown as SiteChecks)).not.toContain(
      'agent_readiness.content_signal.invalid',
    );
  });
});

describe('uncheckedReportRules', () => {
  const report = (robotsAnalysis: unknown) => ({ crawlability_analysis: { robotsAnalysis } });

  it.each([
    ['could not be verified', { status: 'Warn', blockedGenerativeAgents: [] }],
    ['failed with an error', { status: 'Fail', blockedGenerativeAgents: [] }],
    ['is not there', undefined],
  ])('names the robots.txt rule when the access %s', (_name, robots) => {
    expect([...uncheckedReportRules(report(robots))]).toEqual(['crawl.robots.ai_blocked']);
  });

  it.each([
    ['allowed', { status: 'Pass', blockedGenerativeAgents: [] }],
    ['partly blocked', { status: 'Warn', blockedGenerativeAgents: ['GPTBot'] }],
    ['blocked', { status: 'Fail', blockedGenerativeAgents: ['GPTBot'] }],
  ])('names no rule when the access is %s', (_name, robots) => {
    expect([...uncheckedReportRules(report(robots))]).toEqual([]);
  });

  it.each([
    ['no AI extractor read the page', { extraction_method: 'basic-fallback' }],
    ['the main text could not be read', { extractableContent: null }],
  ])('names the extractable content rule when %s', (_name, data) => {
    const robots = report({ status: 'Pass', blockedGenerativeAgents: [] });
    expect([...uncheckedReportRules({ ...robots, ...data })]).toEqual([
      'crawl.extractable_content.low',
    ]);
  });
});
