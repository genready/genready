import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { GAP_LIST_SIZE } from '@shared/aiGaps';
import { PLANS } from '@shared/plans';
import { SAMPLE_PLACES, SAMPLE_WEEK } from '@/components/public/examples/sample-visibility';
import { ENGINE_LABELS } from '@/lib/ai-visibility-basics';
import { placeName } from '@/lib/gap-places';
import { FiveQuestions } from './five-questions';

const PAID = `Part of the Pro and Agency plans, from $${PLANS.pro1.monthlyPrice} a month.`;
const FREE = 'Free. No account needed.';
const TABLE = [
  ['cited', 'Do AI answers cite my site?', PAID, '/ai-visibility', 'How AI visibility works'],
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
    expect(text).toContain(`Get up to ${GAP_LIST_SIZE} suggestions each week`);
    expect(text).toContain('raise your chance to be cited');
    expect(text).toContain('You can run one per week.');
    expect(text).not.toMatch(/each week and give|every week|weekly site scan/i);
    expect(text).not.toMatch(/a plan for each place|guarantee|will be cited|[\u2014!]/i);
  });

  it('names each AI engine, and shows only how often it cites the site', () => {
    const part = $('section[aria-labelledby="cited"]');
    const words = squash(part.text());
    expect(words).not.toMatch(/four AI engines|\bnamed?\b/i);
    const answer = squash(part.find('h2 + p').text());
    for (const { engine, citedPct } of SAMPLE_WEEK.engines) {
      expect(answer).toContain(ENGINE_LABELS[engine]);
      const row = part
        .find('tbody tr')
        .filter((_, tr) => $(tr).text().includes(ENGINE_LABELS[engine]));
      expect(squash(row.text())).toBe(`${ENGINE_LABELS[engine]}${citedPct}%`);
    }
    expect(words).toContain(`Cited in ${SAMPLE_WEEK.citedPct}% of AI answers`);
  });

  it('shows one short line for each place, without the prompts and the links of the app', () => {
    const part = $('section[aria-labelledby="places"]');
    const facts = part.find('li[data-fact]').toArray();
    expect(facts.map((el) => squash($(el).text()))).toEqual([
      'Get up to 20 suggestions each week',
      'Prepared post ideas and pitch emails',
      'Track results after links are added',
    ]);
    const example = part.find('[data-example]');
    expect(example.find('li')).toHaveLength(SAMPLE_PLACES.length);
    for (const place of SAMPLE_PLACES) {
      expect(example.text()).toContain(placeName(place));
      for (const prompt of place.prompts) expect(example.text()).not.toContain(prompt);
    }
    expect(squash(example.text()).split(' ').length).toBeLessThan(50);
  });

  it('puts the text before the example on a phone', () => {
    for (const [id] of TABLE) {
      const html = $.html($(`section[aria-labelledby="${id}"]`));
      expect(html.indexOf('data-fact')).toBeLessThan(html.indexOf('data-example'));
    }
  });
});
