/**
 * Help center search.
 *
 * Runs in the browser over the article list /help already loads, which
 * includes each article's full content. Every query term has to match
 * somewhere in the article (title, alias, excerpt or body); matches in the
 * title and aliases rank highest.
 *
 * Aliases exist because the report and the help center name things
 * differently. The report says "Filler Words", the article's technical name is
 * "Fluff/Bloat Penalty", and a reader types whatever their report showed
 * them. Keys must be real help slugs - shared/helpContent.test.ts checks.
 */
export const HELP_SEARCH_ALIASES: Record<string, readonly string[]> = {
  // Report labels and technical metric names
  'entity-to-token-ratio': ['Entity-to-Token Ratio', 'entity density', 'named entities'],
  'fluff-bloat-penalty': ['Fluff/Bloat Penalty', 'fluff', 'bloat', 'padding'],
  'outbound-citation-density': ['Outbound Citation Density', 'citations', 'references'],
  'semantic-cohesion': ['Semantic Cohesion', 'off-topic', 'relevance'],
  'dom-heading-cleanliness': ['DOM Heading Cleanliness', 'H1', 'H2', 'headings'],
  'table-list-density': ['Table/List Density', 'bullet points', 'tables'],
  'json-ld-schema': ['JSON-LD', 'structured data', 'schema.org', 'rich results'],
  'why-authorship-matters-for-ai-visibility': ['Author Info', 'byline', 'E-E-A-T'],
  'why-word-count-affects-ai-readiness': ['Thin Content', 'word count', 'content length'],
  'information-density-category': ['Density'],
  'lexical-diversity-ttr': ['vocabulary', 'type-token ratio', 'TTR'],
  'tone-analysis': ['Writing Style Match', 'voice', 'writing style'],
  'temporal-word-density': ['dates in content', 'time references'],
  'metadata-freshness': ['dateModified', 'last updated', 'publish date'],
  'content-uniqueness-category': ['Originality', 'duplicate content'],
  'factuality-category': ['evidence', 'claims'],

  // Crawlability (report issue names)
  'bot-access-rules': ['robots.txt', 'AI Access Rules', 'GPTBot', 'ClaudeBot', 'PerplexityBot'],
  'waf-bot-blocking': ['Firewall', 'Cloudflare', 'bot protection', '403 forbidden'],
  'ai-meta-directives': ['Meta Tag Restrictions', 'noai', 'noindex', 'robots meta'],
  'xml-sitemap-crawlability': ['Site Map', 'sitemap.xml'],
  'ttfb-response-time': ['Loading Speed', 'TTFB', 'slow server'],
  'html-payload-size': ['Page Size', 'HTML size'],
  'paywall-detection': ['Paywall', 'login wall', 'gated content'],
  'internal-links-crawlability': ['Internal Links', 'orphan pages'],
  'https-security': ['HTTPS', 'SSL', 'TLS certificate'],

  // JavaScript rendering
  'ai-content-visibility': ['Content Visibility', 'client-side rendering', 'CSR', 'SPA'],
  'javascript-rendering-and-ai-crawlers': ['React', 'Vue', 'single page app', 'CSR', 'SSG'],
  'fixing-javascript-rendering-for-ai-visibility': [
    'SSR',
    'server-side rendering',
    'Next.js',
    'Nuxt',
    'prerender',
  ],
  'how-ai-crawlers-read-your-website': ['Fast vs Deep Crawlers', 'AI bots', 'user agents'],

  // Machine-readable signals
  'llms-txt-file': ['llms.txt', 'llms-full.txt', 'llm_txt'],

  // Agent readiness
  'what-is-agent-readiness': ['Agent Readiness', 'bonus points', 'AI agents'],
  'mcp-server-cards-explained': [
    'MCP',
    'Model Context Protocol',
    'server-card.json',
    'ai-catalog.json',
  ],
  'a2a-agent-cards-explained': ['A2A', 'Agent2Agent', 'agent-card.json', 'agent.json'],
  'what-is-webmcp': ['webMCP', 'modelContext', 'toolManager', 'browser agents'],
  'what-is-nlweb': ['NLWeb', '/ask endpoint', 'natural language'],
  'ai-usage-preferences-content-signals': [
    'Content-Signal',
    'Content Signals',
    'ai-train',
    'AI Usage Preferences',
    'Content-Usage',
  ],
  'markdown-content-negotiation': [
    'Markdown for agents',
    'Markdown for Agents',
    'Markdown content negotiation',
    'text/markdown',
    'Accept header',
  ],
  'agent-skills-for-websites': ['Agent Skills', 'SKILL.md', 'skills index'],
  'ucp-universal-commerce-protocol': ['UCP Commerce', 'shopping agents', 'agentic commerce'],
  'x402-micropayments-for-agents': ['x402 Payments', 'HTTP 402', 'micropayments', 'pay per crawl'],

  // Troubleshooting and account
  'understanding-your-scores': ['score', 'grade', 'rating'],
  'common-errors-explained': ['error', 'failed scan', 'timeout'],
  'report-not-loading': ['blank report', 'stuck', 'spinner'],
};

export interface SearchableHelpArticle {
  slug: string;
  title: string;
  excerpt: string | null;
  content?: string | null;
}

export interface HelpSearchResult<T> {
  article: T;
  score: number;
  /** Body text around the first match, when the match is not visible in the title or excerpt. */
  snippet: string | null;
}

/** Words that carry no meaning in a help query. Dropped unless the query is nothing but. */
const STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'can',
  'do',
  'does',
  'for',
  'how',
  'i',
  'in',
  'is',
  'it',
  'my',
  'of',
  'on',
  'or',
  'the',
  'to',
  'what',
  'why',
  'with',
]);

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

/** HTML to plain, readable text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export function queryTerms(query: string): string[] {
  const terms = normalize(query)
    .split(/[^a-z0-9./_-]+/)
    .map((t) => t.replace(/^[./_-]+|[./_-]+$/g, ''))
    .filter(Boolean);
  const meaningful = terms.filter((t) => !STOPWORDS.has(t));
  return [...new Set(meaningful.length > 0 ? meaningful : terms)];
}

function startsWord(haystack: string, index: number): boolean {
  return index === 0 || !/[a-z0-9]/.test(haystack[index - 1]);
}

function snippetAround(text: string, term: string, radius = 70): string {
  const index = normalize(text).indexOf(term);
  if (index === -1) return '';
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + term.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

export function searchHelpArticles<T extends SearchableHelpArticle>(
  articles: readonly T[],
  query: string,
): HelpSearchResult<T>[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const phrase = normalize(query.trim());

  const results: HelpSearchResult<T>[] = [];
  for (const article of articles) {
    const title = normalize(article.title);
    const aliases = normalize((HELP_SEARCH_ALIASES[article.slug] ?? []).join(' | '));
    const excerpt = normalize(article.excerpt ?? '');
    const bodyText = htmlToText(article.content ?? '');
    const body = normalize(bodyText);

    let score = 0;
    let bodyOnlyTerm: string | null = null;
    let everyTermMatched = true;

    for (const term of terms) {
      const inTitle = title.indexOf(term);
      const inAliases = aliases.indexOf(term);
      const inExcerpt = excerpt.indexOf(term);
      const inBody = body.indexOf(term);

      if (inTitle === -1 && inAliases === -1 && inExcerpt === -1 && inBody === -1) {
        everyTermMatched = false;
        break;
      }
      if (inTitle !== -1) score += startsWord(title, inTitle) ? 12 : 8;
      if (inAliases !== -1) score += startsWord(aliases, inAliases) ? 9 : 6;
      if (inExcerpt !== -1) score += 3;
      if (inBody !== -1) {
        score += 1 + Math.min(body.split(term).length - 1, 5) * 0.2;
        if (inTitle === -1 && inExcerpt === -1 && !bodyOnlyTerm) bodyOnlyTerm = term;
      }
    }
    if (!everyTermMatched) continue;

    if (terms.length > 1 && title.includes(phrase)) score += 15;
    else if (terms.length > 1 && aliases.includes(phrase)) score += 10;

    results.push({
      article,
      score,
      snippet: bodyOnlyTerm ? snippetAround(bodyText, bodyOnlyTerm) || null : null,
    });
  }

  return results.sort(
    (a, b) => b.score - a.score || a.article.title.localeCompare(b.article.title),
  );
}
