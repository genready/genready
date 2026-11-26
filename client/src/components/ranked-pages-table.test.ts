import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';

/**
 * The table is sorted worst-first and was rendering every analyzed page, so
 * on a 200-page site it was a 200-row wall under a heading promising the
 * worst ones. The default view is the first screenful of that ranking; the
 * rest stays one click away rather than always on screen.
 */

function page(i: number, overall: number | null) {
  return {
    id: `p${i}`,
    url: `https://example.com/page-${i}`,
    pageType: 'article',
    weight: '1',
    status: 'complete',
    sectionId: null,
    analysisReportId: `rep${i}`,
    report: {
      id: `rep${i}`,
      finalScores: overall === null ? null : { overall },
      status: 'complete',
    },
  };
}

async function render(pages: unknown[]) {
  const { RankedPagesTable } = await import('./ranked-pages-table');
  const staticHook = () => ['/domains/d1', () => {}];
  return renderToString(
    createElement(
      Router as any,
      { hook: staticHook as any },
      createElement(RankedPagesTable as any, { pages }),
    ),
  ).replace(/<!-- -->/g, '');
}

/** 25 pages scored 10, 20, 30 ... so page-0 is the worst. */
const many = Array.from({ length: 25 }, (_, i) => page(i, 10 + i));

describe('RankedPagesTable', () => {
  it('shows only the ten worst pages by default', async () => {
    const html = await render(many);
    for (let i = 0; i < 10; i++) expect(html).toContain(`/page-${i}<`);
    for (let i = 10; i < 25; i++) expect(html).not.toContain(`/page-${i}<`);
  });

  it('offers the rest behind a control that names the full count', async () => {
    const html = await render(many);
    expect(html).toContain('Show all 25 pages');
  });

  it('says how much of the ranking is on screen', async () => {
    const html = await render(many);
    expect(html).toContain('10 of 25');
  });

  it('renders no control when everything already fits', async () => {
    const html = await render(Array.from({ length: 8 }, (_, i) => page(i, 10 + i)));
    expect(html).not.toContain('Show all');
    for (let i = 0; i < 8; i++) expect(html).toContain(`/page-${i}<`);
  });

  it('still ranks worst first, so the cap keeps the pages that matter', async () => {
    const html = await render([page(1, 90), page(2, 12), page(3, 45)]);
    expect(html.indexOf('/page-2')).toBeLessThan(html.indexOf('/page-3'));
    expect(html.indexOf('/page-3')).toBeLessThan(html.indexOf('/page-1'));
  });

  it('sorts an unscored page last rather than treating it as a zero', async () => {
    const html = await render([page(1, null), page(2, 30)]);
    expect(html.indexOf('/page-2')).toBeLessThan(html.indexOf('/page-1'));
  });
});
