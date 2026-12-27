import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { SOURCES } from '@shared/content/sources';
import { TrustSection } from './trust-section';

describe('the sources of our checks on the home page', () => {
  const html = renderToString(<TrustSection />);
  const links = [...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);

  it('names each source and links to its exact page', () => {
    expect(html).toContain('Our checks are based on');
    expect(links).toEqual([
      ['OpenAI bot documentation', SOURCES.openaiBots],
      ['Anthropic bot documentation', SOURCES.anthropicBots],
      ['Perplexity bot documentation', SOURCES.perplexityBots],
      ['Google Search documentation', SOURCES.googleAiFeatures],
      ['GEO research paper (2023)', SOURCES.geoPaper],
    ]);
  });

  it('never links to a home page', () => {
    for (const [, url] of links) expect(new URL(url).pathname.length).toBeGreaterThan(1);
  });
});
