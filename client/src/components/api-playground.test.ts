import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

/**
 * vitest runs with environment: 'node', so there is no window, document or
 * localStorage here - exactly the condition the server renderer runs under.
 * Rendering the component is the only way to catch browser-global access that
 * happens during render rather than at module scope.
 */
describe('ApiPlayground under server rendering', () => {
  it('has no DOM globals in this environment', () => {
    expect(typeof window).toBe('undefined');
    expect(typeof localStorage).toBe('undefined');
  });

  it('renders on the server without reaching for localStorage', async () => {
    const { ApiPlayground } = await import('./api-playground');
    expect(() => renderToString(createElement(ApiPlayground))).not.toThrow();
  });

  it('renders the api key field empty on the server so hydration cannot mismatch', async () => {
    const { ApiPlayground } = await import('./api-playground');
    const html = renderToString(createElement(ApiPlayground));
    // A stored key must never appear in server HTML: the server cannot read the
    // visitor's storage, so any value here would differ from what the browser
    // renders on hydration.
    expect(html).not.toContain('genready_playground_key');
    expect(html).toContain('<input');
  });
});
