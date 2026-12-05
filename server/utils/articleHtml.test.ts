/**
 * Security audit run-1 (defense in depth): article HTML is rendered with
 * dangerouslySetInnerHTML and in SSR, so it is cleaned once, when it is
 * written. The CSP nonce fix already stops scripts; this removes them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ values: [] as any[], sets: [] as any[] }));

vi.mock('../db', () => {
  const chain = {
    values: (v: any) => {
      h.values.push(v);
      return { returning: async () => [v] };
    },
    set: (v: any) => {
      h.sets.push(v);
      return { where: () => ({ returning: async () => [v] }) };
    },
  };
  return { db: { insert: () => chain, update: () => chain }, pool: {} };
});

const { sanitizeArticleHtml } = await import('./articleHtml');

describe('sanitizeArticleHtml', () => {
  it.each([
    ['<p>a</p><script>alert(1)</script>', 'script'],
    ['<img src="x.png" onerror="alert(1)">', 'onerror'],
    ['<a href="javascript:alert(1)">x</a>', 'javascript:'],
    ['<iframe src="https://evil.example"></iframe>', 'iframe'],
    ['<svg><script>alert(1)</script></svg>', 'script'],
    ['<form action="https://evil.example"><input name="p"></form>', 'form'],
    ['<style>body{display:none}</style><p>x</p>', '<style'],
    ['<object data="x.swf"></object>', 'object'],
    ['<meta http-equiv="refresh" content="0;url=https://evil.example">', 'meta'],
    ['<base href="https://evil.example/">', 'base'],
    ['<script nonce="__SSR_CSP_NONCE__">alert(1)</script>', 'script'],
  ])('removes dangerous markup: %s', (input, banned) => {
    expect(sanitizeArticleHtml(input).toLowerCase()).not.toContain(banned);
  });

  it('keeps the markup that published articles use', () => {
    const html =
      '<h2 style="margin-top:0">Title</h2><p>Text <strong>bold</strong> <em>em</em> <code>x</code></p>' +
      '<div class="callout"><p>note</p></div>' +
      '<table><thead><tr id="r1"><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>' +
      '<pre><code class="language-ts">const a = 1;</code></pre>' +
      '<a href="https://genready.ai/x" target="_blank" rel="noopener noreferrer" class="link">l</a>' +
      '<a href="/help/llms-txt">rel</a><a href="mailto:hi@example.com">m</a>' +
      '<img src="/uploads/articles/a.png" alt="chart" class="wide" width="800" height="400">' +
      '<ol><li>one</li></ol><ul><li>two</li></ul><blockquote>q</blockquote><hr>';
    const out = sanitizeArticleHtml(html);
    for (const kept of [
      '<h2 style="margin-top:0">',
      '<div class="callout">',
      '<tr id="r1">',
      '<code class="language-ts">',
      'href="https://genready.ai/x" target="_blank" rel="noopener noreferrer" class="link"',
      'href="/help/llms-txt"',
      'href="mailto:hi@example.com"',
      'src="/uploads/articles/a.png" alt="chart" class="wide" width="800" height="400"',
      '<blockquote>q</blockquote>',
      '<hr>',
    ]) {
      expect(out).toContain(kept);
    }
  });

  it('keeps plain text that looks like markup as escaped text', () => {
    expect(sanitizeArticleHtml('<p>Use &lt;script&gt; tags</p>')).toBe(
      '<p>Use &lt;script&gt; tags</p>',
    );
  });
});

describe('article writes clean the content', () => {
  beforeEach(() => {
    h.values.length = 0;
    h.sets.length = 0;
  });

  const dirty = '<p>ok</p><img src=x onerror="alert(1)"><script>alert(2)</script>';

  it('storage.createArticle and updateArticle', async () => {
    const { DatabaseStorage } = await import('../storage');
    const s = new DatabaseStorage();
    await s.createArticle({ title: 't', slug: 's', content: dirty } as any);
    await s.updateArticle('id1', { content: dirty } as any);
    await s.updateArticle('id1', { title: 'no content' } as any);
    expect(h.values[0].content).not.toMatch(/onerror|script/i);
    expect(h.values[0].content).toContain('<p>ok</p>');
    expect(h.sets[0].content).not.toMatch(/onerror|script/i);
    expect(h.sets[1]).not.toHaveProperty('content');
  });
});

// Security audit run-3 (low): DOMPurify keeps '<' and '>' inside an attribute
// value and serializes them raw. The article page and the help drawer then cut
// the HTML with regexes, found an '<h2>' or a section heading inside alt="...",
// and rendered the rest of the value as live markup.
describe('markup inside attribute values', () => {
  it.each([
    '<p><img src="/x.png" alt="<h2>x</h2><meta http-equiv=refresh content=0;url=https://evil.test>"></p>',
    '<p><a href="/a" title="</p><h2>What it measures</h2>">a</a></p>',
  ])('drops the attribute: %s', (html) => {
    const out = sanitizeArticleHtml(html);
    expect(out).not.toMatch(/<h2|<meta|&lt;h2/i);
    expect(out.match(/<[a-z]/gi)?.length).toBe(2);
  });

  it('keeps ordinary attributes', () => {
    const html = '<p><img src="/x.png" alt="A &amp; B" title="a=b"></p>';
    expect(sanitizeArticleHtml(html)).toBe(html);
  });
});
