import { describe, expect, it, vi } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { SOURCES } from '@shared/content/sources';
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
const pageAt = (path: string, Page: () => JSX.Element) =>
  load(
    renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <Router ssrPath={path}>
          <Page />
        </Router>
      </QueryClientProvider>,
    ),
  );
const $ = pageAt('/', Home);

it('renders the lower part on the server', () => {
  // An error there is silent: React then leaves the part to the browser, and a crawler gets nothing.
  expect($('template[data-msg], template[data-dgst]')).toHaveLength(0);
  expect($('main h2').length).toBeGreaterThan(3);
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

describe('the answers that left the home page', () => {
  it('says how a page is analyzed on the page about the score', () => {
    const page = pageAt('/how-the-score-works', HowTheScoreWorks);
    expect(squash(page('h2').text())).toContain('How are the results analyzed?');
    // No AI model reads the report. The old text said so.
    expect(squash(page('main').text())).toContain('An AI model has a small part.');
  });

  it('answers the question about AI site builders on the page about JavaScript', () => {
    const page = pageAt('/js-rendering', JsRendering);
    const question = 'I built my site with Lovable, v0, Bolt or Cursor. Is it AI-ready?';
    expect(squash(page('dt').text())).toContain(question);
    expect(page('script[type="application/ld+json"]').text()).toContain(question);
  });
});
