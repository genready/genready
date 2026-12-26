import { describe, it, expect } from 'vitest';
import { buildHelpReportData } from './help-report-data';

const report = (det: Record<string, unknown>) => ({
  deterministicData: {
    crawlability_analysis: {
      robotsAnalysis: { blockedGenerativeAgents: [] },
      sitemapAnalysis: {},
      httpsAnalysis: {},
    },
    ...det,
  },
});

describe('help drawer context for Extractable Content', () => {
  it('gives the share of the main text AI extractors keep, and the word counts', () => {
    const data = buildHelpReportData(
      report({
        extractableContent: {
          percent: 9,
          extractorWords: 115,
          mainTextWords: 1303,
          scoredOn: 'main-text',
        },
      }),
    );

    expect(data['crawl-extractable-content'].value).toBe('9% of main text kept');
    expect(data['crawl-extractable-content'].summary).toContain('115');
    expect(data['crawl-extractable-content'].summary).toContain('1,303');
  });

  it('says so when the page was not measured', () => {
    const data = buildHelpReportData(report({}));

    expect(data['crawl-extractable-content'].value).toBe('Not measured');
  });

  it('says so when no AI extractor read the page', () => {
    const data = buildHelpReportData(
      report({
        extraction_method: 'basic-fallback',
        extractableContent: { percent: 9, extractorWords: 115, mainTextWords: 1303 },
      }),
    );

    expect(data['crawl-extractable-content']).toEqual({
      value: 'Not measured',
      summary: 'We could not measure this page in this scan, or it has too little main text.',
    });
  });
});

describe('help drawer context for the JavaScript Rendering Gap', () => {
  it('tells a server-rendered listing page that AI crawlers can read it', () => {
    const data = buildHelpReportData(
      report({ jsVisibilityGap: { missingPercent: 0, pageType: 'HomePage' } }),
    );

    expect(data['crawl-ai-content-visibility'].summary).toContain('initial HTML');
  });
});
