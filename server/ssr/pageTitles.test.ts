import { beforeEach, describe, expect, it, vi } from 'vitest';
import { load } from 'cheerio';
vi.mock('../db', () => ({ db: {}, pool: {} }));

import { render } from '@/entry-server';
import { createQueryClient } from '@/lib/queryClient';
import { cacheClear } from './htmlCache';
import { createMarkdownMiddleware } from './markdown';
import { SSR_ROUTES } from './routes';

/**
 * The Markdown for an AI agent has only <main>, and a screen reader can jump
 * there. A title above <main> is lost for both.
 */

// The lists and the articles write their own title (markdown.ts).
const PAGES = SSR_ROUTES.map(({ pattern }) => pattern).filter(
  (pattern) => !pattern.includes(':') && pattern !== '/blog' && pattern !== '/help',
);

async function markdown(url: string): Promise<string> {
  let body = '';
  const res: any = { status: () => res, set: () => res, send: (text: string) => (body = text) };
  const req: any = { originalUrl: url, method: 'GET', headers: { accept: 'text/markdown' } };
  await createMarkdownMiddleware({ renderApp: render })(req, res, () => {});
  return body;
}

beforeEach(() => {
  cacheClear();
  process.env.SSR_ROUTES = '*';
});

describe('the title of a public page', () => {
  it.each(PAGES)('%s has one title, inside <main>', async (url) => {
    const $ = load(await render(url, createQueryClient()));
    expect($('h1')).toHaveLength(1);
    expect($('main h1')).toHaveLength(1);
  });

  it.each([
    ['/pricing', 'Fix your pages before AI search leaves you behind'],
    ['/bot', 'GenReadyBot'],
    ['/privacy', 'Privacy Policy'],
    ['/terms', 'Terms of Service'],
    ['/refund', 'Refund & Cancellation Policy'],
  ])('the Markdown of %s starts with it', async (url, title) => {
    expect((await markdown(url)).split('\n')[0]).toBe(`# ${title}`);
  });
});
