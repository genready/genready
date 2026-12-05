import { describe, it, expect } from 'vitest';
import * as cheerio from 'cheerio';
import { analyzeSchemaMarkup } from '../services/schemaService';

// Security audit run-3: readItem searched every item's whole subtree and
// walked up from every property, so nested items cost depth x properties on
// the shared event loop. Parsing very deep nesting is slow in cheerio.load
// itself (a separate issue), so the parse time of the same page is subtracted:
// on the slower CI runner it alone pushed the total past the budget.
const BUDGET_MS = 2000;
const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const thing = '<div itemscope itemtype="https://schema.org/Thing">';

/** Time of the schema check minus the time of one parse of the same page. */
const timed = async (html: string): Promise<number> => {
  let start = performance.now();
  cheerio.load(html);
  const parseMs = performance.now() - start;
  start = performance.now();
  await analyzeSchemaMarkup('https://a.test/', html);
  return performance.now() - start - parseMs;
};

describe('microdata reading is bounded', () => {
  it.each([
    [
      'nested items over many props',
      page(thing.repeat(1500) + '<span itemprop="name">x</span>'.repeat(1500)),
    ],
    [
      'deep plain divs under one item',
      page(thing + '<div>'.repeat(8_000) + '<span itemprop="name">x</span>'.repeat(5_000)),
    ],
    ['a deep itemprop chain', page(thing + '<span itemprop="description">'.repeat(5_000) + 'x')],
  ])('%s', async (_name, html) => {
    expect(await timed(html)).toBeLessThan(BUDGET_MS);
  });
});

const microdata = async (body: string) =>
  (await analyzeSchemaMarkup('https://a.test/', page(body))).detailed_schemas.filter(
    (s: any) => s.format === 'microdata',
  );

describe('microdata reading keeps its meaning', () => {
  it('gives a property to the nearest item only and nests items', async () => {
    const items = await microdata(`
      <div itemscope itemtype="https://schema.org/Product">
        <span itemprop="name">Lamp</span>
        <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
          <meta itemprop="price" content="10">
          <span itemprop="priceCurrency">EUR</span>
        </div>
        <a itemprop="url" href="https://a.test/lamp">link</a>
      </div>`);
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe('Product');
    // The nested Offer is part of the Product, and its price is not the Product's.
    expect([...items[0].properties].sort()).toEqual(['name', 'offers', 'url']);
  });

  it('keeps a nested item with an untyped owner as its own item', async () => {
    const items = await microdata(
      '<div itemscope><div itemprop="x" itemscope itemtype="https://schema.org/Person"><span itemprop="name">A</span></div></div>',
    );
    expect(items.map((i: any) => i.type)).toEqual(['Person']);
  });
});
