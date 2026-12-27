import { describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));

import type { AnalysisReport } from '@shared/schemas/reports';
import { transformReportForApi } from '../utils/apiResponseTransformer';
import { formatReport, reportStructuredContent } from '../mcp/format';

/** What /api/v1 says about AI access and tone. The old fields keep their type and value. */
const report = (over: { robots?: object; tone?: unknown }) =>
  ({
    id: 'r1',
    url: 'https://example.com/',
    status: 'complete',
    deterministicData: { crawlability_analysis: { robotsAnalysis: over.robots } },
    aiPromptResults: over.tone === undefined ? {} : { tone_analysis: { result: over.tone } },
  }) as unknown as AnalysisReport;

const details = (over: { robots?: object; tone?: unknown }) =>
  transformReportForApi(report(over)).scores.details;

describe('robots_txt details', () => {
  it.each([
    ['could not be read', { status: 'Warn', blockedGenerativeAgents: [] }],
    ['is behind bot protection', { status: 'Pass', blockedGenerativeAgents: [], unverified: true }],
  ])('say that the access was not verified when the file %s', (_name, robots) => {
    expect(details({ robots }).robots_txt).toMatchObject({
      aiCrawlersAllowed: true,
      accessUnverified: true,
    });
  });

  it.each([
    [true, { status: 'Pass', blockedGenerativeAgents: [] }],
    [false, { status: 'Warn', blockedGenerativeAgents: ['ChatGPT-User'] }],
  ])('leave the new field out when the answer is %s', (allowed, robots) => {
    const robotsTxt = details({ robots }).robots_txt;
    expect(robotsTxt.aiCrawlersAllowed).toBe(allowed);
    expect(robotsTxt).not.toHaveProperty('accessUnverified');
  });
});

describe('llm_txt details', () => {
  const answer = (checked?: boolean) => {
    const base = report({ robots: { status: 'Pass', blockedGenerativeAgents: [] } });
    const llmTxtAnalysis = { status: 'Warn', isPresent: false, blocksLLMs: false, checked };
    const crawl = (base.deterministicData as { crawlability_analysis: object })
      .crawlability_analysis;
    return transformReportForApi({
      ...base,
      deterministicData: { crawlability_analysis: { ...crawl, llmTxtAnalysis } },
    } as unknown as AnalysisReport);
  };

  it('say that the file was not checked, also in the MCP text', () => {
    expect(answer(false).scores.details.llm_txt).toMatchObject({
      isPresent: false,
      accessUnverified: true,
    });
    expect(formatReport({ data: answer(false) })).toContain(
      'not verified: we could not check llms.txt',
    );
  });

  it.each([true, undefined])('leave the new field out when checked is %s', (checked) => {
    expect(answer(checked).scores.details.llm_txt).not.toHaveProperty('accessUnverified');
  });
});

describe('tone_alignment details', () => {
  const tone = (audience_tone_analysis: object) => ({ audience_tone_analysis });

  it.each([
    ['text', JSON.stringify(tone({ detected_tone: 'technical', suitability_assessment: 'good' }))],
    ['an object', tone({ detected_tone: 'technical', suitability_assessment: 'Good' })],
    ['the old list', tone({ detected_tones: ['technical'], suitability_assessment: 'good' })],
  ])('give the tone and the rating of the AI from %s', (_name, result) => {
    expect(details({ tone: result }).tone_alignment).toMatchObject({
      dominantTone: 'technical',
      suitability: 'good',
      score: 5,
      verdict: 'warn',
    });
  });

  it.each([
    ['no AI result', undefined],
    ['a result that is not JSON', 'Sorry, no.'],
    ['a rating that is not one of the four', tone({ suitability_assessment: 'super' })],
    ['an empty answer', 'null'],
  ])('keep the old values, and give no rating, for %s', (_name, result) => {
    const alignment = details({ tone: result }).tone_alignment;
    expect(alignment).toMatchObject({ dominantTone: 'informational', score: 5 });
    expect(alignment).not.toHaveProperty('suitability');
  });

  it('show the rating in the MCP text, not the fixed score, and add no structured field', () => {
    const rated = { tone: tone({ detected_tone: 'formal', suitability_assessment: 'poor' }) };
    const answer = transformReportForApi(report(rated));
    expect(formatReport({ data: answer })).toContain(
      '- Writing Style Match: formal tone, rated poor',
    );
    expect(formatReport({ data: transformReportForApi(report({})) })).not.toContain(
      'Writing Style Match',
    );
    expect(Object.keys(reportStructuredContent({ data: answer }))).toEqual([
      'reportId',
      'url',
      'status',
      'scope',
      'scores',
      'fixChecklist',
      'locked',
    ]);
  });

  it('say in the MCP text that the AI access was not verified', () => {
    const robots = { status: 'Warn', blockedGenerativeAgents: [] };
    const text = formatReport({ data: transformReportForApi(report({ robots })) });
    expect(text).toMatch(/- AI Access Rules .*not verified/);
  });
});

describe('ai_meta_directives details', () => {
  const metaTags = (tags: object, scoringVersion = 9) =>
    transformReportForApi({
      ...report({}),
      deterministicData: { crawlability_analysis: { scoringVersion, aiDirectives: tags } },
    } as unknown as AnalysisReport).scores.details.ai_meta_directives;

  it('give noai the points and the verdict of noimageai, and still name the tag', () => {
    expect(metaTags({ noai: true })).toMatchObject({ score: 4, verdict: 'warn', noai: true });
    expect(metaTags({ noimageai: true })).toMatchObject({ score: 4, verdict: 'warn' });
    expect(metaTags({ noai: true, noindex: true })).toMatchObject({ score: 0, verdict: 'fail' });
    expect(metaTags({})).toMatchObject({ score: 8, verdict: 'pass' });
  });

  it('show an older report with the points it got', () => {
    expect(metaTags({ noai: true }, 8)).toMatchObject({ score: 0, verdict: 'fail' });
  });
});
