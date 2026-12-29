import { describe, it, expect, vi } from 'vitest';
vi.mock('../db', () => ({ db: {}, pool: {} }));

/**
 * Server-rendered content must be visible before any JavaScript runs.
 *
 * The homepage hero used to start its entrance animation at opacity 0 unless
 * a build-time `x-prerendered` meta tag was present. Server-rendered pages
 * never carry that tag, so the server shipped the hero with
 * `style="opacity:0"`, and on a phone it stayed invisible until the whole
 * bundle downloaded, hydrated and animated it in: about 3 s of Largest
 * Contentful Paint (launch checklist OPS-01). Crawlers read it fine; people
 * saw a blank hero.
 *
 * Scroll reveals may still move content, but never from invisible.
 */

const STATIC_SSR_PAGES = [
  '/',
  '/pricing',
  '/for-agencies',
  '/wordpress',
  '/site-scans',
  '/ai-visibility',
  '/js-rendering',
  '/ai-bot-visits',
  '/support',
  '/privacy',
  '/terms',
  '/refund',
  '/how-the-score-works',
  '/bot',
  '/docs/api',
  '/docs/mcp',
];

describe('server-rendered HTML', () => {
  it.each(STATIC_SSR_PAGES)('%s has no content parked at opacity 0', async (route) => {
    const { render } = await import('@/entry-server');
    const { createQueryClient } = await import('@/lib/queryClient');
    const html = await render(route, createQueryClient());
    expect(html.length).toBeGreaterThan(500);
    expect(html.match(/opacity:\s*0(?![.\d])/g) ?? []).toEqual([]);
  });
});
