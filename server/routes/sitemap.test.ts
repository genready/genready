import { describe, it, expect, vi } from 'vitest';
import { PLANS } from '@shared/plans';
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getArticles: vi.fn(async () => ({ articles: [] })) } }));

import express from 'express';
import request from 'supertest';
import sitemapRouter from './sitemap';
import { SSR_ROUTES } from '../ssr/routes';

const app = express().use(sitemapRouter);

describe('robots.txt', () => {
  it('names the AI crawlers explicitly and allows them', async () => {
    const res = await request(app).get('/robots.txt');
    for (const agent of [
      'GPTBot',
      'OAI-SearchBot',
      'ChatGPT-User',
      'ClaudeBot',
      'Claude-User',
      'PerplexityBot',
      'Google-Extended',
    ]) {
      expect(res.text).toContain(`User-agent: ${agent}`);
    }
    expect(res.text).toContain('Allow: /');
  });

  it('keeps authenticated app routes out of the index', async () => {
    const res = await request(app).get('/robots.txt');
    for (const p of ['/dashboard', '/admin', '/settings', '/profile', '/api-keys']) {
      expect(res.text).toContain(`Disallow: ${p}`);
    }
    // Verify Disallow rules are present for multiple crawler groups, not just once
    const disallowDashboardCount = (res.text.match(/Disallow: \/dashboard/g) || []).length;
    expect(disallowDashboardCount).toBeGreaterThan(1);
  });

  it('declares AI usage preferences in every group', async () => {
    const res = await request(app).get('/robots.txt');
    const groups = res.text.split('\n\n').filter((g) => g.startsWith('User-agent:'));

    expect(groups.length).toBeGreaterThan(10);
    // A crawler with its own group ignores the `*` group, so each group needs the line.
    for (const group of groups) {
      expect(group, group.split('\n')[0]).toContain(
        'Content-Signal: search=yes, ai-input=yes, ai-train=no',
      );
    }
  });

  // /demo/ holds a sample page with AI readiness problems on purpose, for the
  // demo video. One of them: GPTBot may not read it. No other crawler loses
  // access, and GPTBot keeps the rest of the site.
  it('blocks only GPTBot from the demo page', async () => {
    const res = await request(app).get('/robots.txt');
    const groups = res.text.split('\n\n').filter((g) => g.startsWith('User-agent:'));
    const blocking = groups.filter((g) => g.split('\n').includes('Disallow: /demo/'));

    expect(blocking.map((g) => g.split('\n')[0])).toEqual(['User-agent: GPTBot']);
    expect(blocking[0]).toContain('Allow: /');
  });

  it('points at the sitemap', async () => {
    const res = await request(app).get('/robots.txt');
    expect(res.text).toContain('Sitemap: https://genready.ai/sitemap.xml');
  });
});

describe('llms.txt', () => {
  it('gives the help the name that the page has', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.text).toContain('- [Docs and help](https://genready.ai/help): ');
    expect(res.text).not.toMatch(/help center/i);
  });

  it('serves plain text describing the product and its endpoints', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('# GenReady');
    expect(res.text).toContain('https://genready.ai/docs/api');
    expect(res.text).toContain('https://genready.ai/docs/mcp');
  });

  it('lists the marketing pages for agencies, WordPress, JavaScript rendering and AI bot visits', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.text).toContain('(https://genready.ai/for-agencies)');
    expect(res.text).toContain('(https://genready.ai/wordpress)');
    expect(res.text).toContain('(https://genready.ai/js-rendering)');
    expect(res.text).toContain('(https://genready.ai/ai-bot-visits)');
    expect(res.text).toContain('(https://genready.ai/site-scans)');
    expect(res.text).toContain('(https://genready.ai/ai-visibility)');
    expect(res.text).toContain('(https://genready.ai/how-the-score-works)');
  });

  it('states the Free daily scan limit instead of unlimited scans', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.text).not.toMatch(/unlimited/i);
    expect(res.text).toContain(`${PLANS.free.scansPerDayPerUser} a day`);
  });
});

describe('sitemap.xml', () => {
  it('lists the static marketing pages', async () => {
    const res = await request(app).get('/sitemap.xml');
    expect(res.status).toBe(200);
    for (const p of [
      '/pricing',
      '/site-scans',
      '/ai-visibility',
      '/js-rendering',
      '/for-agencies',
      '/wordpress',
      '/ai-bot-visits',
      '/how-the-score-works',
      '/bot',
    ]) {
      expect(res.text).toContain(`<loc>https://genready.ai${p}</loc>`);
    }
  });

  // Every page the server renders for crawlers belongs in the sitemap. The
  // list in sitemap.ts is written by hand, and /docs/api, /docs/mcp and
  // /refund were missing from it.
  it('lists every static page in the SSR route table', async () => {
    const res = await request(app).get('/sitemap.xml');
    const staticPages = SSR_ROUTES.map((r) => r.pattern).filter((p) => !p.includes(':'));
    expect(staticPages.length).toBeGreaterThan(10);
    for (const p of staticPages) {
      expect(res.text, p).toContain(`<loc>https://genready.ai${p === '/' ? '' : p}</loc>`);
    }
  });
});
