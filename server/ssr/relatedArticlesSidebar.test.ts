import { describe, it, expect, vi } from 'vitest';
import { JSDOM } from 'jsdom';

vi.mock('../db', () => ({ db: {}, pool: {} }));

// The related-articles sidebar spaces its entries with a `divide-y` container.
// Both the dividers and the vertical padding resolve against the container's
// DIRECT children, and wouter's <Link> wraps every entry in its own <a>. So any
// padding (and especially the `first:`/`last:` variants that trim the ends of
// the list) has to sit on that <a>. Put it on an inner element instead and every
// entry is simultaneously :first-child and :last-child of its own wrapper, which
// cancels the padding on all of them and collapses the list - the bug this
// guards against.

const article = (slug: string, title: string) => ({
  id: `id-${slug}`,
  title,
  slug,
  content: '<h2>Section</h2><p>Body.</p>',
  excerpt: `Excerpt for ${title}.`,
  category: 'blog',
  status: 'published',
  authorId: null,
  featuredImage: null,
  metaTitle: null,
  metaDescription: null,
  publishedAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

async function renderArticlePage() {
  const { render } = await import('@/entry-server');
  const { createQueryClient } = await import('@/lib/queryClient');

  const current = article('current-post', 'Current Post');
  const queryClient = createQueryClient();
  queryClient.setQueryData(['/api/articles', 'blog', 'current-post'], current);
  queryClient.setQueryData(['/api/articles', 'blog'], {
    articles: [
      current,
      article('sibling-one', 'Sibling One'),
      article('sibling-two', 'Sibling Two'),
      article('sibling-three', 'Sibling Three'),
    ],
  });

  const html = await render('/blog/current-post', queryClient);
  return new JSDOM(html, { url: 'https://example.com/blog/current-post' }).window.document;
}

function relatedList(doc: Document) {
  const container = [...doc.querySelectorAll('div')].find(
    (el) => el.className.includes('divide-y') && el.querySelector('a[href^="/blog/"]') !== null,
  );
  if (!container) throw new Error('related-articles list container not found');
  return container;
}

describe('related articles sidebar', () => {
  it('renders more than one related entry', async () => {
    const list = relatedList(await renderArticlePage());
    expect(list.children.length).toBeGreaterThan(1);
  });

  it('puts the vertical padding on the direct children of the divider container', async () => {
    const list = relatedList(await renderArticlePage());

    for (const child of [...list.children]) {
      expect(child.className).toMatch(/(?:^|\s)(?:py|pt|pb)-\d/);
    }
  });

  it('does not trim padding with first:/last: variants on an only child', async () => {
    const list = relatedList(await renderArticlePage());

    for (const child of [...list.children]) {
      const trimmers = [...child.querySelectorAll('*')].filter(
        (el) =>
          /(?:first|last):(?:py|pt|pb)-0/.test(el.className) &&
          el.parentElement?.children.length === 1,
      );
      expect(trimmers).toHaveLength(0);
    }
  });

  it('lists only titles - no excerpt text in the sidebar', async () => {
    const list = relatedList(await renderArticlePage());
    expect(list.textContent).toContain('Sibling One');
    expect(list.textContent).not.toContain('Excerpt for Sibling One.');
  });
});
