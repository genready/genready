import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { extractStatisticsFromHTML } from '../workers/analysis/statisticsExtractor';
import { analyzeDensity } from '../services/densityService';
import { capNumberRuns } from '../utils/pageText';

// Security audit run-3: a long run of digits (or digits with commas) made the
// unanchored \d+ regexes in the statistics and density passes quadratic on the
// shared event loop. Many distinct stats and wide table rows were quadratic too.
const BUDGET_MS = 1500;
const N = 200_000;

const timed = async (fn: () => unknown): Promise<number> => {
  const start = performance.now();
  await fn();
  return performance.now() - start;
};

describe('statistics extraction is bounded on hostile pages', () => {
  const pages = {
    digits: `<p>Normal text here. ${'1'.repeat(N)}</p>`,
    commaGroups: `<p>Normal text here. 1${',000'.repeat(N / 4)}</p>`,
    distinctPercents: `<p>${Array.from({ length: 30_000 }, (_, i) => `${i}% `).join('')}</p>`,
    digitsThenSpaces: `<div>${`<p>${'1'.repeat(30)}${' '.repeat(4_900)}x</p>`.repeat(100)}</div>`,
    // 40,000 cells: the cell lookup on a row was quadratic (4.5 s, now 0.5 s).
    wideRow: `<table><tr><th>h</th></tr><tr>${'<td>12345</td>'.repeat(40_000)}</tr></table>`,
  };
  it.each(Object.entries(pages))('%s', async (_name, html) => {
    const $ = cheerio.load(html);
    expect(await timed(() => extractStatisticsFromHTML($))).toBeLessThan(BUDGET_MS);
  });

  it('still finds normal statistics', async () => {
    const stats = await extractStatisticsFromHTML(
      '<p>Revenue grew by 45% last year, and the company now serves 12,000 customers worldwide.</p>',
    );
    const found = stats.map((s) => s.statistic).join(' | ');
    expect(found).toContain('45%');
    expect(found).toContain('12,000 customers');
  });
});

describe('density analysis is bounded on hostile text', () => {
  it.each([
    ['digits', `Normal words here. ${'1'.repeat(N)}`],
    ['digits and dots', `Normal words here. ${'1.'.repeat(N / 2)}`],
  ])('%s', async (_name, text) => {
    expect(await timed(() => analyzeDensity(text))).toBeLessThan(BUDGET_MS);
  });
});

describe('capNumberRuns', () => {
  it('keeps normal numbers and cuts runs over 30 characters', () => {
    expect(capNumberRuns('Pay $1,299.99 for 3 seats')).toBe('Pay $1,299.99 for 3 seats');
    expect(capNumberRuns(`x ${'9'.repeat(40)} y`)).toBe(`x ${'9'.repeat(30)} y`);
  });
});
