import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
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
  });
});
