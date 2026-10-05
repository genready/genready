/**
 * Markdown negotiation for genready.ai's own public pages, so the site passes
 * the "Markdown for agents" check it scores other sites on.
 *
 * An AI agent that prefers `text/markdown` in its Accept header gets a
 * markdown version at the same URL. Browsers never send `text/markdown`, so
 * they keep getting the SSR HTML. Like the SSR middleware, any miss or failure
 * calls next(): this can never make a page worse than the HTML it replaces.
 *
 * Spec: docs/superpowers/specs/2026-10-04-markdown-for-agents-design.md
 */
import type { RequestHandler } from 'express';
import type { QueryClient } from '@tanstack/react-query';
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { BASE_URL } from '@shared/pageMeta';
import { matchRoute, enabledRoutes, type PrefetchEntry } from './routes';
import { cacheGet, cacheSet, MD_KEY_PREFIX } from './htmlCache';
import { CACHE_CONTROL, renderRouteApp } from './middleware';

const MARKDOWN_HEADERS = {
  'Content-Type': 'text/markdown; charset=utf-8',
  'Cache-Control': CACHE_CONTROL,
  Vary: 'Accept',
};

/** Below this, the page has no real content and the HTML is the better answer. */
const MIN_CONTENT_CHARS = 50;

const LIST_TITLES: Record<string, string> = {
  '/help': 'Help center',
  '/blog': 'Blog',
};

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '*',
  strongDelimiter: '**',
});

// Turndown's default pads list markers to 4 columns ("-   item"). One space
// is the common form and saves tokens on long lists.
turndown.addRule('listItem', {
  filter: 'li',
  replacement(content, node, options) {
    const body = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n/gm, '\n  ');
    const parent = node.parentNode as HTMLElement | null;
    let prefix = `${options.bulletListMarker} `;
    if (parent?.nodeName === 'OL') {
      const start = Number(parent.getAttribute('start') ?? 1);
      prefix = `${start + Array.prototype.indexOf.call(parent.children, node)}. `;
    }
    return prefix + body + (node.nextSibling && !/\n$/.test(body) ? '\n' : '');
  },
});

interface ArticleLike {
  slug: string;
  title: string;
  excerpt: string | null;
  content?: string;
  category: string;
}

/**
 * True when the client ranks `text/markdown` at least as high as `text/html`.
 * `*\/*` alone never selects markdown, so a browser always gets HTML.
 */
export function prefersMarkdown(accept: string | undefined): boolean {
  if (!accept) return false;
  let markdownQ = -1;
  let htmlQ = -1;
  for (const part of accept.split(',')) {
    const [type, ...params] = part
      .trim()
      .toLowerCase()
      .split(';')
      .map((s) => s.trim());
    const qParam = params.find((p) => p.startsWith('q='));
    const parsed = qParam ? Number.parseFloat(qParam.slice(2)) : 1;
    const q = Number.isFinite(parsed) ? parsed : 0;
    if (type === 'text/markdown') markdownQ = Math.max(markdownQ, q);
    else if (type === 'text/html') htmlQ = Math.max(htmlQ, q);
  }
  return markdownQ > 0 && markdownQ >= htmlQ;
}

function htmlToMarkdown(html: string): string {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, button, form, iframe, [aria-hidden="true"]').remove();
  return turndown.turndown($('body').html() ?? '').trim();
}

function articleUrl(a: ArticleLike): string {
  return `${BASE_URL}/${a.category === 'help' ? 'help' : 'blog'}/${a.slug}`;
}

function articleMarkdown(a: ArticleLike): string {
  const parts = [`# ${a.title}`];
  if (a.excerpt) parts.push(a.excerpt);
  parts.push(htmlToMarkdown(a.content ?? ''));
  parts.push(`---\nSource: ${articleUrl(a)}`);
  return parts.join('\n\n') + '\n';
}

function listMarkdown(title: string, articles: ArticleLike[]): string {
  const items = articles.map(
    (a) => `- [${a.title}](${articleUrl(a)})${a.excerpt ? `: ${a.excerpt}` : ''}`,
  );
  return [`# ${title}`, items.join('\n')].join('\n\n') + '\n';
}

/** Static pages: only `<main>`, so navigation and the footer stay out. */
function mainMarkdown(appHtml: string): string {
  const $ = cheerio.load(appHtml);
  const main = $('main').first();
  return main.length ? htmlToMarkdown(main.html() ?? '') : '';
}

function dataFor<T>(entries: PrefetchEntry[], index: number): T | undefined {
  return entries[index]?.data as T | undefined;
}

export function createMarkdownMiddleware(deps: {
  renderApp(url: string, queryClient: QueryClient): Promise<string>;
}): RequestHandler {
  return async (req, res, next) => {
    if (req.method !== 'GET') return next();
    if (!prefersMarkdown(req.headers?.accept)) return next();

    let matched;
    try {
      matched = matchRoute(req.originalUrl);
    } catch {
      return next();
    }
    if (!matched) return next();
    if (!enabledRoutes(process.env.SSR_ROUTES).has(matched.route.pattern)) return next();

    const path = matched.canonicalPath;
    const key = `${MD_KEY_PREFIX}${path}`;
    const cached = cacheGet(key);
    if (cached) return res.status(200).set(MARKDOWN_HEADERS).send(cached);

    try {
      // route.load applies the published-only filter, so drafts never leak.
      const loaded = await matched.route.load(matched.params);
      if (!loaded) return next();

      const pattern = matched.route.pattern;
      let markdown: string;
      if (pattern.endsWith('/:slug')) {
        const article = dataFor<ArticleLike>(loaded.entries, 0);
        markdown = article ? articleMarkdown(article) : '';
      } else if (LIST_TITLES[pattern]) {
        const list = dataFor<{ articles: ArticleLike[] }>(loaded.entries, 0);
        markdown = listMarkdown(LIST_TITLES[pattern], list?.articles ?? []);
      } else {
        const { appHtml, queryClient } = await renderRouteApp(path, loaded.entries, deps.renderApp);
        queryClient.clear();
        markdown = mainMarkdown(appHtml);
      }

      if (markdown.replace(/\s/g, '').length < MIN_CONTENT_CHARS) return next();

      cacheSet(key, markdown, matched.route.ttlMs);
      return res.status(200).set(MARKDOWN_HEADERS).send(markdown);
    } catch (error) {
      console.error(`[ssr] markdown render failed for ${path}:`, error);
      return next();
    }
  };
}
