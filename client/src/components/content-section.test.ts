import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement as h } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ContentSection } from './content-section';
import { contentCategories } from '@shared/scoring';

/**
 * Thin Content is the one content row with no category behind it: the score
 * does not own it, the worker emits it as an issue, and the report shows it
 * so a page the domain analysis calls thin says so when you open it. That
 * makes it the row most likely to drift, so its thresholds and its blank
 * states are pinned here.
 */

function scoreData() {
  const categories: Record<string, unknown> = {};
  for (const cat of contentCategories) categories[cat.name] = { score: 7, metrics: {} };
  return { overall: 7, categories } as never;
}

function report(words: number | null, pageType: string) {
  return {
    url: 'https://example.com/post',
    deterministicData:
      words == null
        ? null
        : {
            extractedWordCount: words,
            enhanced_schema_analysis: { likelyPageType: pageType },
          },
    aiPromptResults: null,
  } as never;
}

function render(words: number | null, pageType: string): string {
  return renderToString(
    h(
      QueryClientProvider,
      { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
      h(ContentSection, { report: report(words, pageType), contentScoreData: scoreData() }),
    ),
  );
}

describe('Thin Content row', () => {
  it('shows the extractable word count', () => {
    const html = render(1500, 'article');
    expect(html).toContain('Thin Content');
    expect(html).toContain('1,500 words');
  });

  it('reminds of a badly short article and names the limit', () => {
    const html = render(120, 'article');
    expect(html).toContain('This page has few words (120)');
    expect(html).toContain('500+ words');
  });

  it('leaves a long article alone', () => {
    expect(render(1500, 'article')).not.toContain('This page has few words');
  });

  it('does not call a short homepage thin', () => {
    // The same 200 words that would fail an article clear a homepage's bar.
    expect(render(200, 'homepage')).not.toContain('This page has few words');
    expect(render(200, 'article')).toContain('This page has few words');
  });

  it('is omitted for locked viewers rather than reported as zero words', () => {
    const html = render(null, 'article');
    expect(html).not.toContain('Thin Content');
    expect(html).not.toContain('0 words');
  });
});
