import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { load } from 'cheerio';
import { SOURCES } from '@shared/content/sources';
import { QuestionList, faqPage, type Question } from './questions';

const ITEMS: readonly Question[] = [
  {
    question: 'Does it help?',
    answer: 'See a study by X today.',
    source: { key: 'ahrefsSchema', text: 'a study by X' },
  },
  { question: 'Is it free?', answer: 'Yes.' },
];

describe('the questions of a public page', () => {
  const html = renderToStaticMarkup(<QuestionList items={ITEMS} />);
  const $ = load(html);

  it('shows each answer without a click, under a heading', () => {
    expect(
      $('h3')
        .toArray()
        .map((el) => [$(el).text(), $(el).next('p').text()]),
    ).toEqual(ITEMS.map(({ question, answer }) => [question, answer]));
    expect(html).not.toContain('aria-expanded');
    expect(html).not.toContain('<details');
  });

  it('links the words of the answer that name a source', () => {
    expect($('a')).toHaveLength(1);
    expect($('a').attr('href')).toBe(SOURCES.ahrefsSchema);
    expect($('a').text()).toBe('a study by X');
  });

  it('makes the structured data from the same list', () => {
    expect(faqPage(ITEMS)).toEqual({
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Does it help?',
          acceptedAnswer: { '@type': 'Answer', text: 'See a study by X today.' },
        },
        {
          '@type': 'Question',
          name: 'Is it free?',
          acceptedAnswer: { '@type': 'Answer', text: 'Yes.' },
        },
      ],
    });
  });

  it('refuses a source whose words are not in the answer, so no link gets lost', () => {
    const broken: Question[] = [
      { question: 'A?', answer: 'B.', source: { key: 'ahrefsSchema', text: 'missing words' } },
    ];
    expect(() => renderToStaticMarkup(<QuestionList items={broken} />)).toThrow(/missing words/);
  });
});
