import { describe, expect, it, vi } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { NEWEST_ARTICLES_KEY } from '@shared/articleList';
import { SOURCES } from '@shared/content/sources';
import { PLANS } from '@shared/plans';
import { CRAWLABILITY_CAPS } from '@shared/scoreFacts';
import { HOME_QUESTIONS } from '@/components/home/questions';
import Home from './home';
import HowTheScoreWorks from './how-the-score-works';
import JsRendering from './js-rendering';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => <form /> }));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
vi.mock('@/components/upgrade-prompt-dialog', () => ({ UpgradePromptDialog: () => null }));
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => ({ user: null, isAuthenticated: false }) }));

const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
const pageAt = (path: string, Page: () => JSX.Element, client = new QueryClient()) =>
  load(
    renderToString(
      <QueryClientProvider client={client}>
        <Router ssrPath={path}>
          <Page />
        </Router>
      </QueryClientProvider>,
    ),
  );
const ARTICLES = ['one', 'two', 'three'].map((slug) => ({
  id: slug,
  slug,
  title: `Article ${slug}`,
  excerpt: 'What it says.',
  featuredImage: null,
  publishedAt: '2026-12-20T08:00:00.000Z',
  createdAt: '2026-12-20T08:00:00.000Z',
}));
const withArticles = new QueryClient();
withArticles.setQueryData(NEWEST_ARTICLES_KEY, { articles: ARTICLES });
const $ = pageAt('/', Home, withArticles);

const ORDER = [
  'cited',
  'places',
  'read',
  'reach',
  'whole-site',
  'agents',
  'report',
  'agencies',
  'developers',
  'faq',
  'blog',
  'start',
];
const titlesOf = (page: typeof $) =>
  page('main h2')
    .toArray()
    .map((el) => page(el).attr('id'));
const part = (id: string) => $(`section[aria-labelledby="${id}"]`);

describe('the home page', () => {
  it('names our official pages: the company, and the product in each directory', () => {
    const graph = $('script[type="application/ld+json"]')
      .toArray()
      .flatMap((el) => JSON.parse($(el).text())['@graph'] ?? []);
    const pagesOf = (type: string) => graph.find((item) => item['@type'] === type)?.sameAs;
    expect(pagesOf('Organization')).toEqual([
      'https://x.com/HDRobots',
      'https://github.com/genready',
    ]);
    expect(pagesOf('SoftwareApplication')).toEqual([
      'https://github.com/genready/genready',
      'https://claude.ai/directory/genready',
      expect.stringContaining('42bccf43-c376-4481-b6b0-b14aefab52b6'),
      'https://wordpress.org/plugins/genready/',
    ]);
  });

  it('sells the result in the first line', () => {
    expect(squash($('h1').text())).toBe('Get your website into AI answers');
    const main = squash($('main').text());
    expect(main).toContain('Scan any page for free.');
    expect(main.indexOf('Connect your AI agent')).toBeLessThan(
      main.indexOf('Do AI answers cite my site?'),
    );
  });

  // An error in the lower part is silent: React leaves it to the browser, and a crawler gets nothing.
  it('renders each part on the server, in this order', () => {
    expect(titlesOf($)).toEqual(ORDER);
    for (const id of ORDER) expect(part(id)).toHaveLength(1);
  });

  it('names each part by what the reader gets', () => {
    expect(squash(part('report').find('h2').text())).toBe('Know what to fix first');
    expect(squash(part('agencies').find('h2').text())).toBe('Show clients if ChatGPT names them');
    expect(squash(part('developers').find('h2').text())).toBe('Check your pages after each deploy');
  });

  it('shows a score that a page with a refused AI search bot can get', () => {
    const refused = CRAWLABILITY_CAPS.find(({ problem }) => /blocks a part/.test(problem))!;
    const report = part('report');
    expect(report.text()).toContain('OAI-SearchBot');
    const score = Number(/(\d+) \/ 100/.exec(squash(report.text()))![1]);
    // Access is half of the total. The example also has a claim without a source.
    expect(score).toBeLessThan(50 + refused.cap / 2);
    expect(score).toBeLessThanOrEqual(65);
  });

  // The server also sends this page as Markdown, where text in <pre> alone is not code.
  it('marks each command as code', () => {
    const commands = $('main pre').toArray();
    expect(commands.length).toBeGreaterThan(3);
    for (const pre of commands) expect($(pre).children('code').text()).toBe($(pre).text());
  });

  it('shows the fixes before the score, and explains the score on its own page', () => {
    const report = part('report');
    const shown = squash(report.text());
    expect(report.find('ol li')).toHaveLength(3);
    expect(shown.indexOf('Fix first')).toBeLessThan(shown.indexOf('Page score'));
    expect(shown).toContain('Example with made-up numbers');
    expect(report.find('a[href="/how-the-score-works"]')).toHaveLength(1);
  });

  it('takes the numbers of the agency plan from the code, and promises no automatic scan', () => {
    const { agency10, agency50 } = PLANS;
    expect(squash(part('agencies').text())).toContain(
      `${agency10.monitoredDomains} to ${agency50.monitoredDomains} client sites`,
    );
    expect(squash($('main').text())).not.toMatch(/every week|weekly site scan|checked each week/i);
  });

  it('gives the developers a request that works with the API', () => {
    const code = part('developers').find('pre').text();
    expect(code).toContain('https://genready.ai/api/v1/analyze');
    expect(code).toContain('Content-Type: application/json');
  });

  it('has no em dash, no exclamation mark and no text that needs a click', () => {
    expect(squash($('main').text())).not.toMatch(/[\u2014!]/);
    expect($('main').find('details, [aria-expanded], [hidden]')).toHaveLength(0);
  });

  it('links to the three newest articles', () => {
    const links = part('blog')
      .find('a[href^="/blog/"]')
      .toArray()
      .map((el) => $(el).attr('href'));
    expect(links).toEqual(['/blog/one', '/blog/two', '/blog/three']);
    expect(part('blog').find('a[href="/blog"]')).toHaveLength(1);
  });

  it('leaves the blog part out when there are no articles', () => {
    expect(titlesOf(pageAt('/', Home))).toEqual(ORDER.filter((id) => id !== 'blog'));
  });
});

describe('the questions of the home page', () => {
  const faq = $('section[aria-labelledby="faq"]');
  const inData = $('script[type="application/ld+json"]')
    .toArray()
    .flatMap((el) => JSON.parse($(el).text())['@graph'] ?? [])
    .find((node) => node['@type'] === 'FAQPage').mainEntity;

  it('shows eight questions with their answers, without a click', () => {
    expect(squash(faq.find('h2').text())).toBe('Questions people ask');
    expect(faq.find('h3')).toHaveLength(8);
    expect(faq.find('button, details, [aria-expanded], [hidden]')).toHaveLength(0);
    expect($.html()).not.toContain('faq-trigger-');
  });

  it('has the same questions and answers in the structured data', () => {
    expect(inData).toHaveLength(8);
    const shown = faq
      .find('h3')
      .toArray()
      .map((el) => [squash($(el).text()), squash($(el).next('p').text())]);
    expect(
      inData.map((q: { name: string; acceptedAnswer: { text: string } }) => [
        q.name,
        q.acceptedAnswer.text,
      ]),
    ).toEqual(shown);
  });

  it('answers the three questions that were missing, first', () => {
    expect(HOME_QUESTIONS.slice(0, 3).map((q) => q.question)).toEqual([
      'Can AI bots read a page that needs JavaScript?',
      'How do you track AI answers?',
      'Where do the ideas for adding my site come from?',
    ]);
  });

  it('links to the two studies that it names, and names no source that is switched off', () => {
    const links = faq
      .find('a')
      .toArray()
      .map((el) => $(el).attr('href'));
    expect(links).toEqual([SOURCES.vercelCrawlers, SOURCES.ahrefsSchema]);
    expect(faq.text()).not.toMatch(/\bX\b|Twitter/);
  });
});

describe('what left the home page', () => {
  it('shows the measured gaps of recent scans on the page about JavaScript', () => {
    const client = new QueryClient();
    client.setQueryData(['/api/stats'], {
      recentFindings: [{ framework: 'Next.js', missingPercent: 62 }],
    });
    const page = pageAt('/js-rendering', JsRendering, client);
    expect(squash(page('main').text())).toContain('From recent scans');
  });

  it('says how a page is analyzed on the page about the score', () => {
    const page = pageAt('/how-the-score-works', HowTheScoreWorks);
    expect(squash(page('h2').text())).toContain('How are the results analyzed?');
    // No AI model reads the report. The old text said so.
    expect(squash(page('main').text())).toContain('An AI model has a small part.');
    // server/services/embeddingService.ts gives "Semantic Cohesion", a check of the content score.
    expect(squash(page('main').text())).toContain(
      'A second model compares the text with the title',
    );
  });

  it('answers the question about AI site builders on the page about JavaScript', () => {
    const page = pageAt('/js-rendering', JsRendering);
    const question = 'I built my site with Lovable, v0, Bolt or Cursor. Is it AI-ready?';
    expect(squash(page('dt').text())).toContain(question);
    expect(page('script[type="application/ld+json"]').text()).toContain(question);
  });
});
