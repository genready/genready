import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { DashboardContext } from '@/contexts/dashboard-context';
import NotFound from './not-found';

describe('NotFound', () => {
  const html = renderToString(
    <Router ssrPath="/no-such-page">
      <NotFound />
    </Router>,
  );

  it('speaks to the visitor, not the developer', () => {
    expect(html).toContain('Page not found');
    expect(html).not.toContain('router');
  });

  it('offers a way back', () => {
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/help"');
    expect(html).not.toContain('/dashboard');
  });

  it('names the help as the menu does, and gives each link the height of a finger', () => {
    expect(html).toMatch(/href="\/help"[^>]*>Docs and help</);
    const links = html.match(/<a [^>]*>/g) ?? [];
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toContain('min-h-11');
  });

  it('leads back to the sites in the app', () => {
    const inApp = renderToString(
      <Router ssrPath="/dashboard/no-such-page">
        <DashboardContext.Provider value={{ insideDashboard: true }}>
          <NotFound />
        </DashboardContext.Provider>
      </Router>,
    );
    expect(inApp).toMatch(/href="\/dashboard\/domains"[^>]*>Go to your sites</);
    expect(inApp).not.toContain('href="/"');
    expect(inApp).toContain('href="/help"');
  });
});
