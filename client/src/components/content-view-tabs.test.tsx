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

// aibusinesssummit.com on 2026-11-28: the tabs showed what the article
// extractor kept, 979 words of the raw HTML and 117 of the rendered page, so
// Deep Crawlers seemed to see less than Fast Crawlers. With the visible lines
// stored, both tabs show what a visitor sees, counted like the JS gap card.
const VISIBLE_LINES: Props = {
  readabilityMarkdown: 'The full event, all 3 days.',
  readabilityStaticMarkdown: 'Adura Sanya is an entrepreneur.',
  visibleTextLines: [
    { text: 'Learn From Industry Leaders', words: 4, missing: false },
    { text: 'Watch it, pause it, do it.', words: 6, missing: true },
    { text: 'Sevyn Buffins is a social media strategist.', words: 7, missing: false },
  ],
  serverWordCount: 1607,
  staticWordCount: 979,
  hasJsGap: true,
  rawStaticWordCount: 1447,
  rawRenderedWordCount: 1601,
  extractedWordCount: 117,
};

describe('ContentViewTabs with the visible lines the JS gap was measured on', () => {
  const at = (html: string, text: string) => html.indexOf(text);
  const fastPane = (html: string) =>
    html.slice(at(html, 'data-testid="pane-fast"'), at(html, 'data-testid="pane-deep"'));
  const deepPane = (html: string) => html.slice(at(html, 'data-testid="pane-deep"'));

  it('shows Fast Crawlers only the lines that are in the raw HTML', () => {
    const fast = fastPane(render(VISIBLE_LINES));

    expect(fast).toContain('Learn From Industry Leaders');
    expect(fast).toContain('Sevyn Buffins is a social media strategist.');
    expect(fast).not.toContain('Watch it, pause it, do it.');
    expect(fast).not.toContain('Adura Sanya is an entrepreneur.');
  });

  it('gives a line that needs JavaScript another background than the text around it', () => {
    const deep = deepPane(render(VISIBLE_LINES));
    const pane = deep.match(/class="([^"]*)"[^>]*aria-label="Page content as AI sees it"/)?.[1];
    const line = deep.match(/<p class="([^"]*)"><span[^>]*>\s*Needs JavaScript/)?.[1];
    const background = (classes?: string) => classes?.match(/\bbg-\S+/)?.[0];
    expect(background(pane)).toBeDefined();
    expect(background(line)).toBeDefined();
    expect(background(line)).not.toBe(background(pane));
  });

  it('shows Deep Crawlers every line and marks the ones that need JavaScript', () => {
    const deep = deepPane(render(VISIBLE_LINES));

    expect(deep).toContain('Learn From Industry Leaders');
    expect(deep).toMatch(/Needs JavaScript[\s\S]*Watch it, pause it, do it\./);
    expect(deep.match(/Needs JavaScript<\/span>/g)).toHaveLength(1);
    expect(deep).not.toContain('The full event, all 3 days.');
  });

  it('counts each view the way the JS gap card does, so Fast never exceeds Deep', () => {
    const html = render(VISIBLE_LINES);

    expect(fastPane(html)).toContain('<strong>11 words</strong>');
    expect(deepPane(html)).toContain('<strong>17 words</strong>');
    expect(deepPane(html)).toContain('<strong>6 words</strong>');
    expect(html).not.toContain('979 words');
    expect(html).not.toContain('1,607 words');
  });

  it('shows the extractor views for a report made before the lines were stored', () => {
    const html = render({ ...VISIBLE_LINES, visibleTextLines: null });

    expect(html).toContain('Adura Sanya is an entrepreneur.');
    expect(html).not.toContain('Needs JavaScript');
  });
});

describe('ContentViewTabs for a page that replaces its content', () => {
  const at = (html: string, text: string) => html.indexOf(text);
  const fastPane = (html: string) =>
    html.slice(at(html, 'data-testid="pane-fast"'), at(html, 'data-testid="pane-deep"'));
  const deepPane = (html: string) => html.slice(at(html, 'data-testid="pane-deep"'));
  const replaced: Props = {
    ...VISIBLE_LINES,
    contentReplaced: { rawWords: 979, hiddenWords: 931 },
  };

  it('shows Fast Crawlers the raw HTML they really read, which visitors never see', () => {
    const fast = fastPane(render(replaced));

    expect(fast).toContain('Adura Sanya is an entrepreneur.');
    expect(fast).toContain('<strong>979 words</strong>');
    expect(fast).toContain('931 of them');
    expect(fast).not.toContain('Watch it, pause it, do it.');
  });

  it('shows Deep Crawlers the JavaScript version with the lines that need JavaScript marked', () => {
    const deep = deepPane(render(replaced));

    expect(deep).toMatch(/Needs JavaScript[\s\S]*Watch it, pause it, do it\./);
    expect(deep).toContain('<strong>17 words</strong>');
  });
});

// One view, no tabs: the note says why, so "no JavaScript problem" and "the
// browser read failed" no longer look the same.
describe('ContentViewTabs single view note', () => {
  const PLAIN: Props = {
    readabilityMarkdown: '# Post\n\nBody text.',
    rawStaticWordCount: 1200,
    extractedWordCount: 900,
  };

  it('says both crawlers see the same content when the page does not depend on JavaScript', () => {
    expect(render({ ...PLAIN, jsGap: null })).toContain(
      'Fast Crawlers and Deep Crawlers see the same content. This page does not depend on JavaScript.',
    );
  });

  it('gives the measured gap when it is under 10%', () => {
    expect(render({ ...PLAIN, jsGap: { missingPercent: 4 } })).toContain(
      'Fast Crawlers and Deep Crawlers see the same content. Only 4% of the text visitors see needs JavaScript.',
    );
  });

  it('says the JavaScript version could not be read when the gap is unknown', () => {
    expect(render({ ...PLAIN, jsGap: { missingPercent: null } })).toContain(
      'The JavaScript version of this page could not be read. This view shows only what Fast Crawlers see.',
    );
  });

  it('adds no note when the report has no JS gap data', () => {
    const html = render(PLAIN);
    expect(html).not.toContain('see the same content');
    expect(html).not.toContain('could not be read');
  });
});
