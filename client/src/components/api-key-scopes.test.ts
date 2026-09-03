import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';

/**
 * The picker is the only route by which anyone can grant a key site-wide
 * access, so what it must not do is offer that grant quietly, or pre-select
 * it. Default scopes are not offered at all: every key already has them, and
 * a checkbox that cannot be unchecked is noise.
 */

async function render(selected: string[]) {
  const { ApiKeyScopes } = await import('./api-key-scopes');
  return renderToString(
    createElement(ApiKeyScopes as any, { selected, onToggle: () => {} }),
  ).replace(/<!-- -->/g, '');
}

describe('ApiKeyScopes', () => {
  it('offers site data as an opt-in, unchecked by default', async () => {
    const html = await render([]);
    expect(html).toContain('Read site data');
    expect(html).not.toContain('checked=""');
  });

  it('explains what the scope covers rather than only naming it', async () => {
    const html = await render([]);
    expect(html).toContain('site-wide fix plans');
    expect(html).toContain('domain:read');
  });

  it('checks a scope that is already selected', async () => {
    const html = await render(['domain:read']);
    expect(html).toContain('checked=""');
  });

  it('does not list the scopes every key already carries', async () => {
    const html = await render([]);
    // 'analyze', 'report:read' and friends are granted unconditionally.
    expect(html).not.toContain('report:read');
    expect(html).not.toContain('Run analyses');
  });
});
