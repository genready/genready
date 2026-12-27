import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';

/**
 * The Site Health Report hero. vitest runs with environment: 'node', so these
 * render exactly as the server renderer would - no window, no EventSource -
 * which is also what catches browser-global access during render.
 */

const scores = { overall: 72, content: 68, crawlability: 55 };
const siteChecks = {
  agentStandards: { detectedCount: 3, totalCount: 8 },
} as any;

async function renderHero(overrides: Record<string, unknown> = {}) {
  const { ReportHeader } = await import('./report-header');
  // The hero's help button reads help availability through react-query, so
  // the component now needs a client in context even to render.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return renderToString(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        Router as any,
        { ssrPath: '/' },
        createElement(ReportHeader as any, {
          hostname: 'example.com',
          scores,
          siteChecks,
          homepageReportId: null,
          ...overrides,
        }),
      ),
    ),
  );
}

describe('ReportHeader', () => {
  it('labels the second ring Crawlability, matching the single-URL report', async () => {
    const html = await renderHero();
    expect(html).toContain('Crawlability');
    expect(html).not.toContain('Agent access');
  });

  it('puts the score rings before the screenshot panel', async () => {
    const html = await renderHero();
    expect(html.indexOf('Site Health Score')).toBeGreaterThan(-1);
    expect(html.indexOf('Site Health Score')).toBeLessThan(html.indexOf('Homepage Screenshot'));
  });

  it('explains an absent screenshot rather than shimmering when no homepage was scored', async () => {
    const html = await renderHero({ homepageReportId: null });
    expect(html).toContain('This run did not include the homepage');
  });

  it('renders the shot once the homepage report already carries one', async () => {
    const html = await renderHero({
      homepageReportId: '11111111-1111-4111-8111-111111111111',
      homepageScreenshotUrl: 'https://cdn.example.com/shot.png',
    });
    expect(html).toContain('https://cdn.example.com/shot.png');
    expect(html).toContain('Screenshot of example.com');
  });

  it('places extra icon actions, like PDF export, just before Share', async () => {
    const html = await renderHero({
      extraActions: createElement('button', { 'data-testid': 'button-download-site-pdf' }),
    });
    const pdf = html.indexOf('button-download-site-pdf');
    expect(pdf).toBeGreaterThan(html.indexOf('Homepage Screenshot'));
    expect(pdf).toBeLessThan(html.indexOf('button-share-report'));
  });

  it('says how many pages have no result, only when there are some', async () => {
    expect(await renderHero({ failedPages: 1 })).toContain('1 page could not be scanned.');
    expect(await renderHero({ failedPages: 3 })).toContain('3 pages could not be scanned.');
    expect(await renderHero({ failedPages: 0 })).not.toContain('could not be scanned');
  });

  it('renders without reaching for browser globals', async () => {
    expect(typeof window).toBe('undefined');
    await expect(renderHero()).resolves.toBeTypeOf('string');
  });
});
