import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { AiBotAccess } from './js-visibility-gap';

// React's server renderer separates adjacent text nodes with <!-- -->.
const render = (gap: Parameters<typeof AiBotAccess>[0]['gap']) =>
  renderToString(<AiBotAccess gap={gap} isJavascriptRendered />).replace(/<!-- -->/g, '');

const gap = {
  staticWordCount: 68,
  renderedWordCount: 417,
  missingPercent: 84,
  severity: 'critical' as const,
  renderedWithBrowser: true,
};

describe('AiBotAccess banner', () => {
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
