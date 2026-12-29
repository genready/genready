import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { BRIEFS_PER_MONTH, GAP_LIST_SIZE, PROVE_WEEKS } from '@shared/aiGaps';
import { PLANS } from '@shared/plans';
import { FiveQuestions } from './five-questions';

const PAID = `Part of the Pro and Agency plans, from $${PLANS.pro1.monthlyPrice} a month.`;
const FREE = 'Free. No account needed.';
const TABLE = [
  ['named', 'Do AI answers name me?', PAID, '/ai-visibility', 'How AI visibility works'],
  [
    'places',
    'Where should I add my site to get cited?',
    PAID,
    '/ai-visibility#places',
    'How the suggestions work',
  ],
  ['read', 'Can AI read my page?', FREE, '/js-rendering', 'How the rendering check works'],
  ['reach', 'Can AI bots reach my site?', PAID, '/ai-bot-visits', 'How AI bot visits works'],
  ['whole-site', 'Is my whole site ready for AI?', PAID, '/site-scans', 'How site scans work'],
] as const;

const $ = load(
  renderToString(
    <Router ssrPath="/">
      <FiveQuestions />
    </Router>,
  ),
);
const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
const text = squash($('body').text());

describe('the five questions of the home page', () => {
  it('asks them in order: the result first, then the reasons', () => {
    const titles = $('h2')
      .toArray()
      .map((el) => [$(el).attr('id'), squash($(el).text())]);
    expect(titles).toEqual(TABLE.map(([id, title]) => [id, title]));
  });

  it.each(TABLE)('answers "%s" on the page, with an example', (id, _title, cost, href, more) => {
    const part = $(`section[aria-labelledby="${id}"]`);
    expect(part.find('li[data-fact]')).toHaveLength(3);
    expect(part.text()).toContain('Example with made-up numbers');
    expect(squash(part.text())).toContain(cost);
    const link = part.find(`a[href="${href}"]`);
    expect(squash(link.text())).toBe(more);
  });

  it('needs no click to read an answer, and has no button that does nothing', () => {
    expect($('details, [aria-expanded], [hidden]')).toHaveLength(0);
    expect($('button').filter((_, el) => !$(el).closest('[inert]').length)).toHaveLength(0);
    const ids = $('[id]')
      .toArray()
      .map((el) => $(el).attr('id'));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('takes the limits from the code, and promises neither a citation nor an automatic scan', () => {
    expect(text).toContain(`up to ${GAP_LIST_SIZE} places`);
    expect(text).toContain(`${BRIEFS_PER_MONTH} plans a month for each site`);
    expect(text).toContain(`for ${PROVE_WEEKS} weeks`);
    expect(text).toContain('raise your chance to be cited');
    expect(text).toContain('You can run one per week.');
    expect(text).not.toMatch(/each week and give|every week|weekly site scan/i);
    expect(text).not.toMatch(/a plan for each place|guarantee|will be cited|[\u2014!]/i);
  });

  it('puts the text before the example on a phone', () => {
    for (const [id] of TABLE) {
      const html = $.html($(`section[aria-labelledby="${id}"]`));
      expect(html.indexOf('data-fact')).toBeLessThan(html.indexOf('data-example'));
    }
  });
});
