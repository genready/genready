import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { CrawlabilityAnalysis } from './crawlability-analysis';

// Learn more needs the help provider and its key list; what a row owns is
// which help article it asks for.
vi.mock('@/components/ui/learn-more-button', () => ({
  LearnMore: ({ metricKey }: { metricKey: string }) => <span data-help={metricKey} />,
}));

type Props = Parameters<typeof CrawlabilityAnalysis>[0];

const pass = { status: 'Pass', message: '', recommendation: null };
// Every check passes, so any Fail on the page belongs to the row under test.
const REPORT = {
  httpsAnalysis: pass,
  robotsAnalysis: { ...pass, isAccessible: true, blockedGenerativeAgents: [], robotsUrl: '' },
  sitemapAnalysis: { ...pass, sitemapUrl: '/sitemap.xml', isAccessibleAndValid: true },
  schemaAnalysis: { ...pass, detectedSchemas: [] },
  llmTxtAnalysis: { ...pass, isPresent: true, blocksLLMs: false },
  wafAnalysis: { status: 'Pass', message: '', blockedUserAgents: [], responseCode: 200 },
  ttfbMs: 120,
  aiDirectives: { noai: false, noimageai: false, noindex: false, raw: [] },
  htmlSizeAnalysis: { bytes: 40960, domElements: 600, status: 'Pass' },
  paywallDetection: { detected: false, signals: [], status: 'Pass' },
  internalLinkScore: 2,
  gate: { triggered: false, level: null, cap: 100, reason: null },
  overallScore: 90,
  summary: 'Your page is easy for AI crawlers to read.',
} as unknown as Props['data'];

// React's server renderer separates adjacent text nodes with <!-- -->; drop
// those so assertions read the text a user sees ("40% hidden", not "40<!-- -->% hidden").
const render = (props: Partial<Props> = {}) =>
  renderToString(<CrawlabilityAnalysis data={REPORT} {...props} />).replace(/<!-- -->/g, '');

const extractable = (percent: number | null) => ({
  percent,
  extractorWords: 115,
  mainTextWords: 1303,
  scoredOn: percent != null && percent < 20 ? ('main-text' as const) : ('extractor' as const),
});

describe('Extractable Content row', () => {
  it('fails when AI extractors keep under 20% of the main text, and shows why', () => {
    const html = render({ extractableContent: extractable(9) });

    expect(html).toContain('Extractable Content');
    expect(html).toContain('title="Fail"');
    expect(html).toContain('115 words');
    expect(html).toContain('1,303 words');
    expect(html).toContain('91% dropped');
    expect(html).toContain('Content score based on');
    expect(html).toContain('data-help="crawl-extractable-content"');
  });

  it('passes when the extractor keeps enough of the main text', () => {
    const html = render({ extractableContent: extractable(85) });

    expect(html).toContain('Extractable Content');
    expect(html).toContain('85%');
    expect(html).not.toContain('title="Fail"');
  });

  it('still shows the row, with its help, when it could not be measured', () => {
    const html = render({ extractableContent: null });

    expect(html).toContain('Extractable Content');
    expect(html).toContain('Could not measure');
    expect(html).toContain('data-help="crawl-extractable-content"');
    expect(html).not.toContain('title="Fail"');
  });
});

describe('JavaScript Rendering Gap row', () => {
  const gap = (missingPercent: number, pageType: string | null = null) => ({
    staticWordCount: 157,
    renderedWordCount: 157,
    missingPercent,
    severity: 'low' as const,
    renderedWithBrowser: true,
    detectedFramework: 'Next.js',
    pageType,
  });

  it('does not call the text of a server-rendered listing page short labels', () => {
    const html = render({ jsVisibilityGap: gap(0, 'HomePage') });

    expect(html).not.toContain('short labels and navigation items');
    expect(html).toContain('server-side rendering');
  });

  it('keeps its crawler comparison bars', () => {
    const html = render({ jsVisibilityGap: gap(40) });

    expect(html).toContain('Fast AI crawlers');
    expect(html).toContain('Deep crawlers');
    expect(html).toContain('40% hidden');
  });
});
