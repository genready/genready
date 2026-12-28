import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';

/**
 * The expanded card has one hard constraint: it must not outrun the
 * viewport. Both things that keep it under control - the two-column prose
 * body and the chip grid for example pages - are layout, so they are
 * asserted here as the class contracts that produce them. A regression to a
 * single full-width column per example page is exactly the change that made
 * the card 1,200px tall before, and it would otherwise be silent.
 */

function examplePage(i: number) {
  return {
    reportId: `r${i}`,
    url: `https://example.com/blog/2026/03/why-thin-content-hurts-you-${i}`,
    severity: i % 2 === 0 ? ('critical' as const) : ('medium' as const),
    problem: 'Too short.',
  };
}

function issue(overrides: Record<string, unknown> = {}) {
  return {
    metric: 'Thin Content',
    category: 'content',
    maxSeverity: 'medium',
    affectedPageCount: 1240,
    scannedPageCount: 40,
    confidence: 'medium',
    bySection: [
      {
        signature: 'blog',
        label: 'Blog',
        pageType: 'article',
        prevalence: { sampled: 20, flagged: 14 },
      },
    ],
    examplePages: Array.from({ length: 25 }, (_, i) => examplePage(i)),
    commonFix: 'Add substance.',
    commonProblem: 'Pages are too short to answer anything.',
    ...overrides,
  };
}

async function render(props: Record<string, unknown>, insideDashboard = false) {
  const { IssueCard } = await import('./issue-card');
  const { DashboardContext } = await import('@/contexts/dashboard-context');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  // wouter's default location hook reads window.location, which does not
  // exist under vitest's node environment; a static hook stands in for it.
  const staticHook = () => ['/domains/d1', () => {}];
  return renderToString(
    createElement(
      QueryClientProvider,
      { client },
      createElement(
        Router as any,
        { hook: staticHook as any },
        createElement(
          DashboardContext.Provider,
          { value: { insideDashboard } },
          createElement(IssueCard as any, { onToggle: () => {}, ...props }),
        ),
      ),
    ),
  ).replace(/<!-- -->/g, '');
}

describe('IssueCard', () => {
  it('renders no body at all while collapsed', async () => {
    const html = await render({ issue: issue(), expanded: false });
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('How to fix it');
    expect(html).not.toContain('/blog/');
  });

  it('lays the prose out in two columns from lg up', async () => {
    const html = await render({ issue: issue(), expanded: true });
    expect(html).toContain('lg:grid-cols-2');
    expect(html).toContain('What is wrong');
    expect(html).toContain('How to fix it');
    expect(html).toContain('How we counted');
  });

  it('renders example pages as a multi-column grid, not one row each', async () => {
    const html = await render({ issue: issue(), expanded: true });
    expect(html).toContain('sm:grid-cols-2');
    expect(html).toContain('xl:grid-cols-3');
  });

  it('shows every example page rather than hiding any behind a second click', async () => {
    const html = await render({ issue: issue(), expanded: true });
    for (let i = 0; i < 25; i++) {
      expect(html).toContain(`/report/r${i}`);
    }
    expect(html).toContain('Example pages (25 shown)');
  });

  // The same card is on the public page of a shared site report.
  it('links to the report in the app, and to the public report for a link viewer', async () => {
    const props = { issue: issue(), expanded: true };
    expect(await render(props, true)).toContain('href="/dashboard/report/r0"');
    expect(await render(props)).toContain('href="/report/r0"');
  });

  it('collapses the shared middle of a path so chips stay distinguishable', async () => {
    const html = await render({ issue: issue(), expanded: true });
    // The label keeps the identifying slug; the repeated /2026/03/ goes.
    expect(html).toContain('/blog/…/why-thin-content-hurts-you-7');
    // ...and the untruncated path is still reachable on the title.
    expect(html).toContain('title="/blog/2026/03/why-thin-content-hurts-you-7"');
  });

  it('keeps the header visible while the body is open', async () => {
    const expanded = await render({ issue: issue(), expanded: true });
    expect(expanded).toContain('sticky top-0');
    const collapsed = await render({ issue: issue(), expanded: false });
    expect(collapsed).not.toContain('sticky top-0');
  });

  it('keys the re-scan control to the pages it actually re-scans', async () => {
    const html = await render({ issue: issue(), expanded: true, onRescan: () => {} });
    expect(html).toContain('Re-scan 25 pages');
    // The extrapolated headline count must not leak into the button.
    expect(html).not.toContain('Re-scan 1,240');
  });

  // "Issues and fixes" has many of these buttons, and no view has more than one main button.
  it('has a quiet re-scan button', async () => {
    const html = await render({ issue: issue(), expanded: true, onRescan: () => {} });
    expect(html).toContain('Re-scan 25 pages');
    expect(html).not.toContain('bg-primary');
  });
});
