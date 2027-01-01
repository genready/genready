import { describe, expect, it } from 'vitest';
import { pageLabel, pageLabels, rowsOf } from './setup-pages';

const PRICES_BG = 'https://example.com/%D1%86%D0%B5%D0%BD%D0%B8';

describe('pageLabel', () => {
  it.each([
    ['https://www.example.com/', '/'],
    ['https://example.com/a?id=2', '/a?id=2'],
    [PRICES_BG, '/цени'],
    ['https://example.com/%E0%A4%A', '/%E0%A4%A'],
    ['https://shop.example.com/a', 'shop.example.com/a'],
    ['no address', 'no address'],
  ])('%s is %s', (url, label) => {
    expect(pageLabel(url, 'example.com')).toBe(label);
  });

  it('a site with www in its name has no host in the label', () => {
    expect(pageLabel('https://example.com/a', 'www.example.com')).toBe('/a');
  });
});

describe('pageLabels', () => {
  const labelsOf = (pages: string[]) => [...pageLabels(pages, 'example.com').values()];

  it('is the short label when no other page has it', () => {
    expect(labelsOf(['https://example.com/', 'https://www.example.com/a'])).toEqual(['/', '/a']);
  });

  it('pages with the same short label show the part that is different', () => {
    expect(
      labelsOf([
        'http://example.com/a',
        'https://example.com/a',
        'https://www.example.com/a',
        'https://example.com/b',
      ]),
    ).toEqual(['http://example.com/a', 'https://example.com/a', 'https://www.example.com/a', '/b']);
  });

  it('keeps the real letters in a long label', () => {
    expect(labelsOf([PRICES_BG, PRICES_BG.replace('https', 'http')])).toEqual([
      'https://example.com/цени',
      'http://example.com/цени',
    ]);
  });

  it('shows the exact address when only the code of a letter is different', () => {
    const lower = PRICES_BG.toLowerCase();
    expect(labelsOf([PRICES_BG, lower])).toEqual([PRICES_BG, lower]);
  });
});

describe('rowsOf', () => {
  const pages = Array.from({ length: 1000 }, (_, i) => `https://example.com/p${i}`);

  it('shows the first 100 pages and counts the others', () => {
    expect(rowsOf(pages, '', [])).toEqual({ rows: pages.slice(0, 100), hidden: 900 });
  });

  it('a selected page always has a row without a search', () => {
    expect(rowsOf(pages, '', [pages[500]])).toEqual({
      rows: [...pages.slice(0, 100), pages[500]],
      hidden: 899,
    });
  });

  it('finds a page past the first 100, with spaces and capitals in the search', () => {
    expect(rowsOf(pages, ' P999 ', [])).toEqual({ rows: [pages[999]], hidden: 0 });
  });

  it('shows at most 100 matches', () => {
    expect(rowsOf(pages, 'example', [])).toEqual({ rows: pages.slice(0, 100), hidden: 900 });
  });

  it('a selected match past the first 100 has a row', () => {
    expect(rowsOf(pages, 'example', [pages[500]])).toEqual({
      rows: [...pages.slice(0, 100), pages[500]],
      hidden: 899,
    });
  });

  it('finds an encoded address by its real letters and by its code', () => {
    expect(rowsOf([PRICES_BG], 'Цени', []).rows).toEqual([PRICES_BG]);
    expect(rowsOf([PRICES_BG], '%D1%86', []).rows).toEqual([PRICES_BG]);
  });
});
