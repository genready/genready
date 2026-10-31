import { describe, it, expect, vi } from 'vitest';
import { PLANS } from '@shared/plans';
vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: { getArticles: vi.fn(async () => ({ articles: [] })) } }));

import express from 'express';
import request from 'supertest';
import sitemapRouter from './sitemap';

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

  it('points at the sitemap', async () => {
    const res = await request(app).get('/robots.txt');
    expect(res.text).toContain('Sitemap: https://genready.ai/sitemap.xml');
  });
});

describe('llms.txt', () => {
  it('serves plain text describing the product and its endpoints', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('# GenReady');
    expect(res.text).toContain('https://genready.ai/docs/api');
    expect(res.text).toContain('https://genready.ai/docs/mcp');
  });

  it('lists the marketing pages for agencies, WordPress and JavaScript rendering', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.text).toContain('(https://genready.ai/for-agencies)');
    expect(res.text).toContain('(https://genready.ai/wordpress)');
    expect(res.text).toContain('(https://genready.ai/js-rendering)');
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
    for (const p of ['/pricing', '/js-rendering', '/for-agencies', '/wordpress', '/bot']) {
      expect(res.text).toContain(`<loc>https://genready.ai${p}</loc>`);
    }
  });
});
