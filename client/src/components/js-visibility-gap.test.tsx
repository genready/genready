import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { JsGapDetails, JsGapWarning } from './js-visibility-gap';

// React's server renderer separates adjacent text nodes with <!-- -->.
const text = (node: JSX.Element) => renderToString(node).replace(/<!-- -->/g, '');
const render = (gap: Parameters<typeof JsGapWarning>[0]['gap']) =>
  text(<JsGapWarning gap={gap} isJavascriptRendered onOpenDetails={() => {}} />);

const gap = {
  staticWordCount: 68,
  renderedWordCount: 417,
  missingPercent: 84,
  severity: 'critical' as const,
  renderedWithBrowser: true,
};

describe('JsGapWarning', () => {
  it('says AI crawlers read a different page when the page replaces its content', () => {
    // aibusinesssummit.com, 2026-11-29.
    const html = render({ ...gap, contentReplaced: { rawWords: 979, hiddenWords: 931 } });

    expect(html).toContain('AI crawlers see different content than your visitors');
    expect(html).toContain('931 words');
    expect(html).toContain('84%');
  });

  it('keeps the usual banner for an ordinary gap', () => {
    const html = render(gap);

    expect(html).toContain('84%</strong> of your content is missing from the raw HTML');
    expect(html).not.toContain('different content');
  });
});

describe('the limits of the gap', () => {
  const at = (missingPercent: number | null, isJavascriptRendered = true) => {
    const props = { gap: { ...gap, missingPercent }, isJavascriptRendered };
    return [
      text(<JsGapWarning {...props} onOpenDetails={() => {}} />) !== '',
      text(<JsGapDetails {...props} />) !== '',
    ];
  };

  it('warns from 30%, and has details from 10%', () => {
    expect(at(30)).toEqual([true, true]);
    expect(at(29)).toEqual([false, true]);
    expect(at(10)).toEqual([false, true]);
    expect(at(9)).toEqual([false, false]);
  });

  it('shows nothing when it is unknown, or the page needs no JavaScript', () => {
    expect(at(null)).toEqual([false, false]);
    expect(at(84, false)).toEqual([false, false]);
  });
});
