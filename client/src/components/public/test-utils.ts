import { load } from 'cheerio';
import { staticPageMeta } from '@shared/pageMeta';

const squash = (value: string) => value.replace(/\s+/g, ' ').trim();

/** What is wrong with the HTML of a product page. An empty list means that all rules hold. */
export function productPageProblems(html: string, path: string): string[] {
  const $ = load(html);
  const text = squash($('main').text());
  const problems: string[] = [];
  const check = (ok: boolean, problem: string) => {
    if (!ok) problems.push(problem);
  };

  const levels = $('h1,h2,h3,h4')
    .toArray()
    .map((el) => Number(el.tagName.slice(1)));
  check(levels[0] === 1 && levels.filter((l) => l === 1).length === 1, 'not one h1 at the start');
  check(
    levels.slice(1).every((level, i) => level - levels[i] <= 1),
    'a heading level is left out',
  );

  const ids = $('[id]')
    .toArray()
    .map((el) => $(el).attr('id'));
  check(new Set(ids).size === ids.length, 'an id is there twice');
  for (const section of $('main section').toArray()) {
    const label = $(section).attr('aria-labelledby');
    check($(`[id="${label}"]`).length === 1, `the section "${label}" has no title`);
  }
  for (const link of $('main a[href^="#"]').toArray()) {
    const href = $(link).attr('href')!;
    check($(`[id="${href.slice(1)}"]`).length === 1, `the link ${href} leads nowhere`);
  }

  // A control in an example would do nothing.
  check(
    $('main button')
      .toArray()
      .every((el) => $(el).closest('[inert], form').length === 1),
    'a button that does nothing',
  );
  check($('details, [aria-expanded]').length === 0, 'a text needs a click');
  check(text.includes('Example with made-up numbers'), 'no example is marked');
  check(!/[\u2014!]/.test(text), 'an em dash or an exclamation mark');

  const graph = JSON.parse($('script[type="application/ld+json"]').text())['@graph'];
  const byType = (type: string) =>
    graph.find((node: { '@type': string }) => node['@type'] === type);
  const asked = byType('FAQPage').mainEntity.map(
    (q: { name: string; acceptedAnswer: { text: string } }) => [q.name, q.acceptedAnswer.text],
  );
  const shown = $('section[aria-labelledby="faq"] h3')
    .toArray()
    .map((el) => [squash($(el).text()), squash($(el).next('p').text())]);
  check(shown.length > 0, 'no questions');
  check(
    JSON.stringify(asked) === JSON.stringify(shown),
    'the structured data differs from the page',
  );
  check(
    byType('BreadcrumbList').itemListElement[1].item === staticPageMeta(path)?.canonical,
    'the breadcrumb has another address',
  );
  return problems;
}
