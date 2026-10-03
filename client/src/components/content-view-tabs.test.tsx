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
