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
    expect(html).toContain('Not measured');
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

  it('says when the page replaces its content with JavaScript', () => {
    const html = render({
      jsVisibilityGap: { ...gap(84), contentReplaced: { rawWords: 979, hiddenWords: 931 } },
    }).replace(/<!-- -->/g, '');

    expect(html).toContain('replaces its content with JavaScript');
    expect(html).toContain('931 words');
  });

  it('does not say so for an ordinary gap', () => {
    expect(render({ jsVisibilityGap: gap(84) })).not.toContain('replaces its content');
  });

  it('keeps its crawler comparison bars', () => {
    const html = render({ jsVisibilityGap: gap(40) });

    expect(html).toContain('Fast AI crawlers');
    expect(html).toContain('Deep crawlers');
    expect(html).toContain('40% hidden');
  });
});

describe('Firewall row', () => {
  const BOTS = ['GPTBot', 'ClaudeBot'];

  it('does not blame the firewall when robots.txt is what blocks AI agents', () => {
    const data = {
      ...REPORT,
      robotsAnalysis: {
        status: 'Warn',
        message: 'Some generative AI agents are blocked.',
        recommendation: null,
        isAccessible: true,
        blockedGenerativeAgents: BOTS,
        robotsUrl: '',
      },
      gate: {
        triggered: true,
        level: 'major',
        cap: 50,
        reason: `robots.txt blocks some AI agents: ${BOTS.join(', ')}`,
      },
    } as unknown as Props['data'];
    const html = render({ data });

    expect(html).not.toContain('Blocking detected');
    expect(html).not.toContain('Check that your firewall does not block the AI search bots:');
    expect(html).toContain('No WAF or bot blocking detected');
  });

  it('fails when the firewall blocks AI bots', () => {
    const data = {
      ...REPORT,
      wafAnalysis: {
        status: 'Fail',
        message: 'Cloudflare challenge served to AI bots.',
        blockedUserAgents: BOTS,
        responseCode: 403,
      },
      gate: { triggered: true, level: 'fatal', cap: 10, reason: 'WAF blocks all tested AI bots' },
    } as unknown as Props['data'];
    const html = render({ data });

    expect(html).toContain('Blocking detected');
    expect(html).toContain('WAF blocks all tested AI bots');
    expect(html).toContain('Check that your firewall does not block the AI search bots:');
  });
});

describe('AI Access Rules row', () => {
  it('shows how many of the AI agents we check are blocked', () => {
    const data = {
      ...REPORT,
      robotsAnalysis: {
        status: 'Warn',
        message: '3 of 8 generative AI agents are blocked.',
        recommendation: null,
        isAccessible: true,
        blockedGenerativeAgents: ['GPTBot', 'ClaudeBot', 'CCBot'],
        robotsUrl: '',
      },
    } as unknown as Props['data'];

    expect(render({ data })).toContain('3 of 8 blocked');
  });
});

describe('AI Access Rules row: which part causes the status', () => {
  const missingLlms = {
    ...REPORT,
    llmTxtAnalysis: {
      status: 'Warn',
      message: 'Nothing at /llms.txt.',
      recommendation: null,
      isPresent: false,
      blocksLLMs: false,
    },
  } as unknown as Props['data'];

  it('names a missing llms.txt next to the row value', () => {
    const html = render({ data: missingLlms });
    expect(html).toContain('All allowed');
    expect(html).toContain('No llms.txt');
  });

  it('does not say that an llms.txt is missing when it was not checked', () => {
    const data = {
      ...REPORT,
      llmTxtAnalysis: { ...missingLlms.llmTxtAnalysis, checked: false },
    } as unknown as Props['data'];
    const html = render({ data });
    expect(html).toContain('llms.txt not checked');
    expect(html).not.toContain('No llms.txt');
  });

  it('marks the llms.txt part as Warn and the robots.txt part as Pass', () => {
    const html = render({ data: missingLlms });
    expect(html).toMatch(/title="Pass"[^>]*>[\s\S]*?robots\.txt/);
    expect(html).toMatch(/title="Warn"[^>]*>[\s\S]*?llms\.txt/);
  });

  it('says llms.txt has issues when the file exists but does not pass', () => {
    const data = {
      ...REPORT,
      llmTxtAnalysis: { ...missingLlms.llmTxtAnalysis, isPresent: true },
    } as unknown as Props['data'];
    expect(render({ data })).toContain('llms.txt has issues');
  });

  it('adds no note when llms.txt passes', () => {
    const html = render();
    expect(html).not.toContain('No llms.txt');
    expect(html).not.toContain('llms.txt has issues');
  });
});

describe('Meta Tags Restrictions row', () => {
  it('fails when noindex caps the score, as the server does', () => {
    const data = {
      ...REPORT,
      aiDirectives: { noai: false, noimageai: false, noindex: true, raw: [] },
    } as unknown as Props['data'];
    expect(render({ data })).toContain('title="Fail"');
  });

  const noai = (scoringVersion: number) =>
    render({
      data: {
        ...REPORT,
        scoringVersion,
        aiDirectives: { noai: true, noimageai: false, noindex: false, raw: [] },
      } as unknown as Props['data'],
    });

  it('shows noai and what we know about it, and does not fail the row', () => {
    const html = noai(9);
    expect(html).not.toContain('title="Fail"');
    expect(html).toContain('no large AI company that says it follows this tag');
  });

  it('keeps the Fail of an older report, where noai limited the score', () => {
    expect(noai(8)).toContain('title="Fail"');
  });
});

// Blocking a training crawler is the owner's choice and does not lower the
// score. The row must still say so, and its tips must not ask to undo it.
describe('AI Access Rules row: training crawlers blocked, search bots allowed', () => {
  const trainingBlocked = {
    ...REPORT,
    robotsAnalysis: {
      ...(REPORT as any).robotsAnalysis,
      blockedGenerativeAgents: [],
      blockedTrainingAgents: ['GPTBot', 'ClaudeBot'],
    },
  } as unknown as Props['data'];

  it('says the search bots are allowed and how many training crawlers are blocked', () => {
    const html = render({ data: trainingBlocked });
    expect(html).not.toContain('All allowed');
    expect(html).toContain('Search bots allowed, 2 training crawlers blocked');
  });

  it('names the blocked training crawlers and does not tell the owner to allow them', () => {
    const html = render({ data: trainingBlocked });
    expect(html).toContain('GPTBot, ClaudeBot');
    expect(html).not.toContain('Ensure robots.txt allows GPTBot');
  });
});

describe('AI Access Rules row: bot protection answered for robots.txt', () => {
  it('says that the access was not verified, and not that all are allowed', () => {
    const data = {
      ...REPORT,
      robotsAnalysis: { ...(REPORT as any).robotsAnalysis, unverified: true },
    } as unknown as Props['data'];
    const html = render({ data });
    expect(html).toContain('Not verified');
    expect(html).not.toContain('All allowed');
  });
});
