import { describe, it, expect } from 'vitest';
import { insertArticleSchema, updateArticleSchema } from './schemas/articles';

// Security audit run-3 (low): scripts/prerender.cjs writes /<category>/<slug>.html,
// so a slug or category with '../' wrote files outside dist/prerendered.
const base = { title: 'T', content: 'c', category: 'blog', slug: 'a-b-1' };

describe('article slug and category', () => {
  it.each(['../../index', 'a/../../x', 'a/b', 'A-B', 'a b', 'a?x', 'a#x', '..'])(
    'rejects slug %j',
    (slug) => {
      expect(insertArticleSchema.safeParse({ ...base, slug }).success).toBe(false);
      expect(updateArticleSchema.safeParse({ slug }).success).toBe(false);
    },
  );

  it.each(['..', 'news', 'blog/..'])('rejects category %j', (category) => {
    expect(insertArticleSchema.safeParse({ ...base, category }).success).toBe(false);
  });

  it('accepts a normal blog and help article', () => {
    expect(insertArticleSchema.safeParse(base).success).toBe(true);
    expect(insertArticleSchema.safeParse({ ...base, category: 'help' }).success).toBe(true);
    expect(updateArticleSchema.safeParse({ title: 'New' }).success).toBe(true);
  });
});
