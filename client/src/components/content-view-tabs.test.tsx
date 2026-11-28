import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ContentViewTabs } from './content-view-tabs';

vi.mock('@/components/ui/learn-more-button', () => ({
  LearnMore: () => null,
}));
// DOMPurify needs a browser window, and vitest runs in node. The report page
// is not server-rendered, so passing the markup through is enough here.
vi.mock('dompurify', () => ({ default: { sanitize: (html: string) => html } }));

type Props = Parameters<typeof ContentViewTabs>[0];

// React's server renderer separates adjacent text nodes with <!-- -->.
const render = (props: Props) =>
  renderToString(<ContentViewTabs {...props} />).replace(/<!-- -->/g, '');

/** Each coverage bar's three numbers, in page order. */
function coverageBars(html: string) {
  const visible = [...html.matchAll(/AI-visible: ([\d,]+) words/g)].map((m) => m[1]);
  const filtered = [...html.matchAll(/Filtered: (-?[\d,]+) words/g)].map((m) => m[1]);
  const total = [...html.matchAll(/Total: ([\d,]+) words/g)].map((m) => m[1]);
  return visible.map((v, i) => ({ visible: v, filtered: filtered[i], total: total[i] }));
}

// A client-rendered page (img2m3.vercel.app on 2026-10-03): the raw HTML holds
// only the title, the rendered page holds the copy.
const SPA: Props = {
  readabilityMarkdown: '# img2m3\n\nExtract the mathematical essence of any visual source.',
  readabilityStaticMarkdown: '# img2m3 - Shadcn UI Theme Generator from Any Image',
  serverWordCount: 67,
  staticWordCount: 9,
  hasJsGap: true,
  rawStaticWordCount: 8,
  rawRenderedWordCount: 495,
  extractedWordCount: 67,
};

describe('ContentViewTabs coverage bar', () => {
  it('counts each crawler view against its own page, never going negative', () => {
    const bars = coverageBars(render(SPA));

    expect(bars).toHaveLength(2);
    // Fast: the raw HTML. 9 extracted words against an 8-word raw count
    // (the raw count skips one-letter tokens) reads as 9 of 9, not -1.
    expect(bars[0]).toEqual({ visible: '9', filtered: '0', total: '9' });
    // Deep: the rendered page the report scored.
    expect(bars[1]).toEqual({ visible: '67', filtered: '428', total: '495' });
  });

  it('uses the rendered page for a single view when the browser render was scored', () => {
    const bars = coverageBars(render({ ...SPA, hasJsGap: false }));

    expect(bars).toEqual([{ visible: '67', filtered: '428', total: '495' }]);
  });

  it('uses the raw HTML for a single view when the page was not rendered', () => {
    const bars = coverageBars(
      render({
        readabilityMarkdown: '# Post\n\nBody text.',
        rawStaticWordCount: 1200,
        rawRenderedWordCount: null,
        extractedWordCount: 900,
      }),
    );

    expect(bars).toEqual([{ visible: '900', filtered: '300', total: '1,200' }]);
  });
});

// aibusinesssummit.com on 2026-11-28: on the rendered page the extractor kept
// 117 of 1,607 main-text words. The Deep tab said "1,607 words" above a
// 117-word extract and a 117-word bar. Now both pages are counted on their
// main text (1,503 and 1,607 words), and both views show it.
const MAIN_TEXT_VIEWS: Props = {
  readabilityMarkdown: 'The full event, all 3 days.',
  readabilityStaticMarkdown: 'Adura Sanya is an entrepreneur.',
  mainTextMarkdown: '# AI Business Summit\n\nWatch it, pause it, do it.',
  mainTextStaticMarkdown: '# AI Business Summit\n\nSevyn Buffins is a social media strategist.',
  serverWordCount: 1607,
  staticWordCount: 1503,
  renderedWordCount: 1607,
  hasJsGap: true,
  rawStaticWordCount: 1447,
  rawRenderedWordCount: 1601,
  extractedWordCount: 117,
};

describe('ContentViewTabs when the JS gap was counted on the main text', () => {
  const at = (html: string, heading: string) => html.indexOf(heading);
  const fastPane = (html: string) =>
    html.slice(
      at(html, 'This is what Fast Crawlers see'),
      at(html, 'This is what Deep Crawlers see'),
    );
  const deepPane = (html: string) => html.slice(at(html, 'This is what Deep Crawlers see'));

  it("shows each page's main text", () => {
    const html = render(MAIN_TEXT_VIEWS);

    expect(fastPane(html)).toContain('Sevyn Buffins is a social media strategist.');
    expect(fastPane(html)).not.toContain('Adura Sanya is an entrepreneur.');
    expect(deepPane(html)).toContain('Watch it, pause it, do it.');
    expect(deepPane(html)).not.toContain('The full event, all 3 days.');
  });

  it('gives each view the word count the JS gap card uses', () => {
    const html = render({ ...MAIN_TEXT_VIEWS, serverWordCount: 117 });

    expect(fastPane(html)).toContain('1,503 words</strong> of main content');
    expect(deepPane(html)).toContain('1,607 words</strong> of main content');
    expect(coverageBars(html).map((bar) => bar.visible)).toEqual(['1,503', '1,607']);
  });

  it('says why the views show the main text', () => {
    const html = render(MAIN_TEXT_VIEWS);

    expect(fastPane(html)).toContain('AI text extractors kept too little');
    expect(deepPane(html)).toContain('AI text extractors kept too little');
  });

  it("shows the extractor's text when no main text was stored", () => {
    const html = render({
      ...MAIN_TEXT_VIEWS,
      mainTextMarkdown: null,
      mainTextStaticMarkdown: null,
    });

    expect(deepPane(html)).toContain('The full event, all 3 days.');
    expect(html).not.toContain('AI text extractors kept too little');
  });
});
