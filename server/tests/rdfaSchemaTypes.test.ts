import { describe, it, expect } from 'vitest';
import { analyzeSchemaMarkup } from '../services/schemaService';

const types = async (body: string) =>
  (
    await analyzeSchemaMarkup(
      'https://example.com/',
      `<!doctype html><html><body>${body}</body></html>`,
    )
  ).detailed_schemas
    .filter((s: any) => s.format === 'rdfa')
    .map((s: any) => s.type);

// Wikipedia pages carry typeof="mw:Transclusion" and friends, which the
// report listed as schema types ("Found: Article, Transclusion, ...").
describe('RDFa types', () => {
  it('ignores typeof values from other vocabularies', async () => {
    expect(
      await types('<span typeof="mw:Transclusion">x</span><div typeof="foaf:Person">y</div>'),
    ).toEqual([]);
  });

  it('keeps schema: prefixed and full schema.org types', async () => {
    expect(
      await types(
        '<div typeof="schema:Article"><span property="headline">A</span></div><div typeof="https://schema.org/Recipe">R</div>',
      ),
    ).toEqual(['Article', 'Recipe']);
  });

  it('keeps a plain type under a schema.org vocab', async () => {
    expect(
      await types('<main vocab="https://schema.org/"><div typeof="Product">P</div></main>'),
    ).toEqual(['Product']);
  });

  it('ignores a plain type with no schema.org vocab in scope', async () => {
    expect(await types('<div typeof="Product">P</div>')).toEqual([]);
  });
});
