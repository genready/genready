/**
 * The public pages behind our texts about AI search. One list, so that a link
 * that moves is corrected in one place.
 */
export const SOURCES = {
  geoPaper: 'https://arxiv.org/abs/2311.09735',
  vercelCrawlers: 'https://vercel.com/blog/the-rise-of-the-ai-crawler',
  ahrefsSchema: 'https://ahrefs.com/blog/schema-ai-citations/',
  ahrefsFreshness: 'https://ahrefs.com/blog/do-ai-assistants-prefer-to-cite-fresh-content/',
  openaiBots: 'https://developers.openai.com/api/docs/bots',
  anthropicBots:
    'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
  perplexityBots: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers',
  googleAiFeatures: 'https://developers.google.com/search/docs/fundamentals/ai-optimization-guide',
  googleAiSources:
    'https://developers.google.com/search/docs/fundamentals/gen-ai-attribution-factuality',
  googleUcp: 'https://developers.google.com/merchant/ucp',
  fineweb: 'https://huggingface.co/datasets/HuggingFaceFW/fineweb',
  chromeWebMcp: 'https://developer.chrome.com/docs/ai/webmcp/imperative-api',
} as const;

/** A link for the help texts, which are HTML strings. */
export function sourceLink(source: keyof typeof SOURCES, text: string): string {
  return `<a href="${SOURCES[source]}" target="_blank" rel="noopener noreferrer">${text}</a>`;
}
