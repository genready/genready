import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { load } from 'cheerio';
import { Router } from 'wouter';
import {
  AI_BOT_CATALOG,
  FIRST_LOAD_DAYS,
  PAGE_ROWS_KEPT_DAYS,
  SCREEN_DAYS,
  TOTALS_KEPT_MONTHS,
} from '@shared/aiBots';
import { warningText } from '@shared/aiBotText';
import { TRIAL_DAYS } from '@shared/plans';
import { EXAMPLE } from '@/components/ai-bot-visits/example-data';
import AiBotVisits from './ai-bot-visits';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));
vi.mock('@/components/url-input-form', () => ({ UrlInputForm: () => <form /> }));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
vi.mock('@/components/upgrade-prompt-dialog', () => ({ UpgradePromptDialog: () => null }));
vi.mock('@/hooks/use-scan-launcher', () => ({
  useScanLauncher: () => ({ upgradePromptData: {} }),
}));

const html = renderToString(
  <Router ssrPath="/ai-bot-visits">
    <AiBotVisits />
  </Router>,
);
const $ = load(html);
const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
const jsonLd = JSON.parse($('script[type="application/ld+json"]').text());
const main = $('main').clone();
const text = squash(main.text());

describe('AI bot visits page', () => {
  it('has one h1 and never skips a heading level', () => {
    const levels = $('h1,h2,h3,h4')
      .toArray()
      .map((h) => Number(h.tagName.slice(1)));
    expect(levels[0]).toBe(1);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    levels.slice(1).forEach((level, i) => expect(level - levels[i]).toBeLessThanOrEqual(1));
  });

  it('has no id twice and labels every section', () => {
    const ids = $('[id]')
      .toArray()
      .map((el) => $(el).attr('id'));
    expect(new Set(ids).size).toBe(ids.length);
    for (const section of $('main section').toArray()) {
      const label = $(section).attr('aria-labelledby');
      expect($(`[id="${label}"]`)).toHaveLength(1);
    }
  });

  it('names every bot of the catalog and gives their number', () => {
    for (const { id } of AI_BOT_CATALOG) expect(text).toContain(id);
    expect(text).toContain(`${AI_BOT_CATALOG.length} bots`);
  });

  it('shows the warning in the words of the product, and marks each example', () => {
    const { title, body } = warningText(EXAMPLE.warning);
    expect(text).toContain(title);
    expect(text).toContain(body);
    expect(text.match(/Example with made-up numbers/g)).toHaveLength(2);
  });

  it('has no control in the examples, because it would do nothing', () => {
    expect($('main button')).toHaveLength(0);
    expect($('main table a')).toHaveLength(0);
  });

  it('names our own site only in the real case, never in an example', () => {
    const cause = squash($('section[aria-labelledby="cause"]').text());
    expect(cause).toContain(
      '0 of about 2,530 visits by Claude-SearchBot got through to hdrobots.com',
    );
    expect(cause).toContain('Real numbers, 24 November to 23 December 2026');
    expect(cause).toContain('error 403 (access forbidden)');
    expect(cause).toContain('We changed the rule on 24 December.');
    const rest = load(html);
    rest('section[aria-labelledby="cause"]').remove();
    expect(rest.html()).not.toMatch(/hdrobots/i);
  });

  it('takes the plan and the history facts from the code', () => {
    expect(text).toContain(`${TRIAL_DAYS}-day free trial`);
    expect(text).toContain(`first charge is on day ${TRIAL_DAYS + 1}`);
    expect(text).toContain('Pro and Agency');
    expect(text).toContain(`${FIRST_LOAD_DAYS} days`);
    expect(text).toContain(`${PAGE_ROWS_KEPT_DAYS} days`);
    expect(text).toContain(`${TOTALS_KEPT_MONTHS} months`);
  });

  it('says on the first screen that the site must use the Cloudflare proxy', () => {
    const hero = squash($('section[aria-labelledby="hero-title"]').text());
    expect(hero).toContain('Your site must use the Cloudflare proxy.');
    expect(hero).toContain("Works on Cloudflare's Free plan");
  });

  it('says what the screen shows, and does not promise a growing history', () => {
    const answer = squash($('#faq-list dt:contains("How far back")').next().text());
    expect(answer).toContain(`The screen shows the last ${SCREEN_DAYS} days`);
    expect(text).not.toContain('history grows');
  });

  it('separates what GenReady reads from what it keeps', () => {
    const access = $('section[aria-labelledby="access"]');
    const list = (title: string) => squash(access.find(`h3:contains("${title}")`).next().text());
    expect(list('What it reads')).toContain('any request in the last 7 days');
    expect(list('What it keeps')).toContain('page address');
    expect(list('What it keeps')).toContain('The ID of your Cloudflare login');
    expect(list('What it keeps')).toContain('stored encrypted');
    expect(list('What it keeps')).not.toMatch(/requests/i);
  });

  it('says where the warning is: nobody gets an email about it', () => {
    expect(text).toContain('you see a warning on the page of your site');
    expect(text).not.toMatch(/get (a )?warnings?/);
  });

  it('leads to the trial and to a scan', () => {
    expect($('main a[href="/pricing"]').length).toBeGreaterThanOrEqual(2);
    expect($('main a[href="#scan"]')).toHaveLength(1);
    expect($('#scan form')).toHaveLength(1);
  });

  it('has the same questions and answers in the structured data and on the page', () => {
    const faq = jsonLd['@graph'].find((n: { '@type': string }) => n['@type'] === 'FAQPage');
    expect(faq.mainEntity.length).toBeGreaterThan(5);
    const shown = $('#faq-list > div')
      .toArray()
      .map((el) => [squash($(el).find('dt').text()), squash($(el).find('dd').text())]);
    expect(
      faq.mainEntity.map((q: { name: string; acceptedAnswer: { text: string } }) => [
        q.name,
        q.acceptedAnswer.text,
      ]),
    ).toEqual(shown);
    const crumbs = jsonLd['@graph'].find(
      (n: { '@type': string }) => n['@type'] === 'BreadcrumbList',
    );
    expect(crumbs.itemListElement[1].item).toBe('https://genready.ai/ai-bot-visits');
  });

  it('keeps the copy rules: no em dash, no exclamation mark, no "brief"', () => {
    expect(text).not.toMatch(/[\u2014!]|\bbriefs?\b/i);
  });

  it('gives every viewer the same HTML', () => {
    const again = renderToString(
      <Router ssrPath="/ai-bot-visits">
        <AiBotVisits />
      </Router>,
    );
    expect(again).toBe(html);
  });
});
