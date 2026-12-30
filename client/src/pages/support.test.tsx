import { expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { load } from 'cheerio';
import { Router } from 'wouter';
import Support from './support';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

it('skips no heading level', () => {
  const $ = load(
    renderToString(
      <Router ssrPath="/support">
        <Support />
      </Router>,
    ),
  );
  const headings = $('main :is(h1, h2, h3, h4, h5, h6)')
    .map((_, h) => `${h.tagName} ${$(h).text()}`)
    .get();
  expect(headings).toEqual([
    'h1 How can we help?',
    'h2 Email support',
    'h2 Response time',
    'h2 Docs and help',
  ]);
});
