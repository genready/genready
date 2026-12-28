import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';

/**
 * Crawlability leads the issues list on purpose: an access problem gates the
 * score outright, so it is always the higher-leverage fix. Ordering by
 * whatever the aggregator happened to return would be silent if it regressed.
 */

function issue(overrides: Record<string, unknown>) {
  return {
    metric: 'Metric',
    category: 'content',
    maxSeverity: 'medium',
    affectedPageCount: 4,
    scannedPageCount: 10,
    confidence: 'exact',
    bySection: [],
    examplePages: [],
    commonFix: 'Do the thing.',
    commonProblem: 'The thing is missing.',
    ...overrides,
  };
}

async function render(issues: unknown[] | undefined, props: Record<string, unknown> = {}) {
  const { DomainIssuesSection } = await import('./domain-issues-section');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  // wouter's default location hook reads window.location, which does not
  // exist under vitest's node environment; a static hook stands in for it.
  const staticHook = () => ['/domains/d1', () => {}];
  // React separates adjacent text nodes with <!-- --> markers, so strip them
  // before asserting on rendered copy.
  return renderToString(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        Router as any,
        { hook: staticHook as any },
        createElement(DomainIssuesSection as any, {
          issues,
          failed: false,
          onRetry: () => {},
          domainId: 'd1',
          ...props,
        }),
      ),
    ),
  ).replace(/<!-- -->/g, '');
}

describe('DomainIssuesSection', () => {
  it('says "No issues" only after an answer, also for a link viewer', async () => {
    const NONE = 'No issues detected';
    expect(await render([])).toContain(NONE);
    for (const readOnly of [false, true]) {
      const failed = await render(undefined, { failed: true, readOnly });
      expect(failed).toContain('Could not load the issues.');
      expect(failed).toContain('Try again');
      expect(failed).not.toContain(NONE);
      expect(await render(undefined, { readOnly })).not.toContain(NONE);
    }
  });

  it('keeps the list when a later request fails', async () => {
    const html = await render([issue({ metric: 'Firewall' })], { failed: true });
    expect(html).toContain('Firewall');
    expect(html).not.toContain('Could not load');
  });

  it('puts Crawlability before Content', async () => {
    const html = await render([
      issue({ metric: 'Thin Content', category: 'content' }),
      issue({ metric: 'Firewall', category: 'crawlability', maxSeverity: 'critical' }),
    ]);
    expect(html.indexOf('Crawlability')).toBeLessThan(html.indexOf('Content'));
    expect(html.indexOf('Firewall')).toBeLessThan(html.indexOf('Thin Content'));
  });

  it('omits a group with no issues rather than showing an empty heading', async () => {
    const html = await render([issue({ metric: 'Thin Content', category: 'content' })]);
    expect(html).toContain('Content');
    expect(html).not.toContain('Crawlability');
  });

  it('counts every issue in the heading', async () => {
    const html = await render([
      issue({ metric: 'A', category: 'content' }),
      issue({ metric: 'B', category: 'crawlability' }),
      issue({ metric: 'C', category: 'crawlability' }),
    ]);
    expect(html).toContain('Issues found - 3');
  });

  it('drops the per-row category chip now that the groups carry it', async () => {
    const html = await render([issue({ metric: 'Firewall', category: 'crawlability' })]);
    // The heading says Crawlability once; the row must not repeat it.
    expect(html.split('Crawlability').length - 1).toBe(1);
  });

  it('renders the severity pill with its label', async () => {
    const html = await render([issue({ metric: 'Firewall', maxSeverity: 'critical' })]);
    expect(html).toContain('severity-critical');
    expect(html).toContain('Critical');
  });
});
