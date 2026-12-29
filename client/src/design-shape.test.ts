import { describe, expect, it } from 'vitest';
import { linesWith } from './source-scan';

// Controls have corners of 8 px and cards of 12 px (rounded-xl). A page is 1,160 px wide
// (max-w-page) and running text 720 px (max-w-read).
const LARGE_CORNER = /\brounded(?:-[a-z]{1,2})?-(?:2xl|3xl)\b/;
const OWN_WIDTH = /\bmax-w-(?:3xl|4xl|5xl|6xl|7xl)\b/;

const PUBLIC_PAGES = [
  'components/audience-sections.tsx',
  'components/footer.tsx',
  'components/header.tsx',
  'components/home-below-fold.tsx',
  'components/public/product-page.tsx',
  'components/public/questions.tsx',
  'components/public/section.tsx',
  'components/public/styles.ts',
  ...[
    'ai-bot-visits',
    'ai-visibility',
    'api-docs',
    'article',
    'blog-list',
    'bot',
    'for-agencies',
    'help-list',
    'how-the-score-works',
    'js-rendering',
    'mcp-docs',
    'pricing',
    'privacy',
    'refund',
    'site-scans',
    'support',
    'terms',
    'wordpress',
  ].map((page) => `pages/${page}.tsx`),
];

describe('the shape of the pages', () => {
  it('has no corner larger than 12 px', () => {
    expect(linesWith(LARGE_CORNER)).toEqual([]);
  });

  it('gives the public pages the two shared widths', () => {
    expect(linesWith(OWN_WIDTH, { only: PUBLIC_PAGES })).toEqual([]);
  });

  // Without a column for phones, the column grows with a long line and the card cuts the text.
  it('gives the example cards of the home page a column on phones', () => {
    const NO_PHONE_COLUMN = /\bgrid md:grid-cols-2\b/;
    expect(linesWith(NO_PHONE_COLUMN, { only: ['components/homepage-previews.tsx'] })).toEqual([]);
  });
});
