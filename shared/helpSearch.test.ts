import { htmlToText, queryTerms, searchHelpArticles } from './helpSearch';

const article = (slug: string, title: string, excerpt = '', content = '') => ({
  slug,
  title,
  excerpt,
  content,
});

const corpus = [
  article(
    'fluff-bloat-penalty',
    'Filler Words: Cutting the Fluff from Your Content',
    'Why padding hurts citations.',
    '<p>This metric measures stopwords and vague adjectives.</p>',
  ),
  article(
    'bot-access-rules',
    'Bot Access Rules: Which AI Crawlers Your robots.txt Lets In',
    'Allow GPTBot and friends.',
    '<p>Add a <code>User-agent: GPTBot</code> block.</p>',
  ),
  article(
    'xml-sitemap-crawlability',
    'XML Sitemap: Your Site&#39;s Roadmap',
    '',
    '<p>Reference your sitemap from robots.txt with a Sitemap: line &amp; keep it fresh.</p>',
  ),
];

describe('queryTerms', () => {
  it('lowercases, splits, dedupes and drops stopwords', () => {
    expect(queryTerms('How do I fix my Robots.txt robots.txt?')).toEqual(['fix', 'robots.txt']);
  });

  it('keeps stopwords when the query is nothing else', () => {
    expect(queryTerms('how to')).toEqual(['how', 'to']);
  });

  it('returns nothing for punctuation-only input', () => {
    expect(queryTerms('  ?! ')).toEqual([]);
  });
});

describe('searchHelpArticles', () => {
  it('finds an article by the name the report uses, via its aliases', () => {
    const results = searchHelpArticles(corpus, 'fluff bloat penalty');
    expect(results[0].article.slug).toBe('fluff-bloat-penalty');
  });

  it('ranks a title match above a body-only match', () => {
    const results = searchHelpArticles(corpus, 'robots.txt');
    expect(results.map((r) => r.article.slug)).toEqual([
      'bot-access-rules',
      'xml-sitemap-crawlability',
    ]);
  });

  it('requires every term to match somewhere', () => {
    expect(searchHelpArticles(corpus, 'robots.txt fluff')).toEqual([]);
  });

  it('returns a readable snippet when the match is only in the body', () => {
    const [result] = searchHelpArticles(corpus, 'keep it fresh');
    expect(result.article.slug).toBe('xml-sitemap-crawlability');
    expect(result.snippet).toContain('& keep it fresh');
    expect(result.snippet).not.toContain('<p>');
  });

  it('returns no snippet when the title or excerpt already shows the match', () => {
    const [result] = searchHelpArticles(corpus, 'filler');
    expect(result.snippet).toBeNull();
  });

  it('returns nothing for an empty query', () => {
    expect(searchHelpArticles(corpus, '   ')).toEqual([]);
  });

  it('tolerates articles without content or excerpt', () => {
    const results = searchHelpArticles(
      [{ slug: 'x', title: 'Crawl budget', excerpt: null }],
      'crawl',
    );
    expect(results).toHaveLength(1);
  });
});

describe('htmlToText', () => {
  it('strips tags, scripts and entities', () => {
    expect(htmlToText('<p>A &amp; B</p><script>alert(1)</script><b>C</b>')).toBe('A & B C');
  });
});
