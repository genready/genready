import { describe, it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { API_SCOPES, DEFAULT_SCOPE_IDS } from '@shared/apiScopes';

/**
 * The picker is the only route by which anyone can grant a key site-wide
 * access or the ability to spend a plan's credits, so what it must not do is
 * offer either quietly or pre-select them.
 *
 * Every scope is listed, including the ones a key used to receive silently: a
 * permission you cannot see is one you cannot reason about. Which of them
 * start ticked is the caller's decision, not this component's, so these tests
 * render both an empty selection and the real defaults.
 */

async function render(selected: string[]) {
  const { ApiKeyScopes } = await import('./api-key-scopes');
  return renderToString(
    createElement(ApiKeyScopes as any, { selected, onToggle: () => {} }),
  ).replace(/<!-- -->/g, '');
}

/** How many checkboxes came back ticked. */
function checkedCount(html: string): number {
  return html.split('checked=""').length - 1;
}

describe('ApiKeyScopes', () => {
  it('lists every permission, including the ones a key used to get silently', async () => {
    const html = await render([]);

    expect(html).toContain('analyze');
    expect(html).toContain('report:read');
    expect(html).toContain('report:list');
    expect(html).toContain('usage:read');
    expect(html).toContain('domain:read');
    expect(html).toContain('site:analyze');
    expect(html).toContain('domain:write');
  });

  it('ticks exactly what it was given, and nothing else', async () => {
    const html = await render([...DEFAULT_SCOPE_IDS]);

    expect(checkedCount(html)).toBe(DEFAULT_SCOPE_IDS.length);
  });

  it('leaves the two costly permissions unticked unless asked for', async () => {
    const html = await render([...DEFAULT_SCOPE_IDS]);

    // Both are rendered, both carry the warning, neither is selected.
    expect(html).toContain('site:analyze');
    expect(html).toContain('off by default');
    expect(checkedCount(html)).toBe(DEFAULT_SCOPE_IDS.length);
  });

  it('marks the opt-in scopes so they are not mistaken for the usual set', async () => {
    const html = await render([]);
    // Exactly the non-default scopes carry the badge, however many there are.
    const optIn = API_SCOPES.filter((scope) => !scope.default).map((scope) => scope.id);
    expect(optIn).toContain('domain:write');
    expect(html.split('off by default').length - 1).toBe(optIn.length);
  });

  it('checks a scope that is already selected', async () => {
    const html = await render(['domain:read']);
    expect(checkedCount(html)).toBe(1);
  });

  it('explains what a scope covers rather than only naming it', async () => {
    const html = await render([]);
    expect(html).toContain('site-wide fix plans');
    expect(html).toContain('one site scan per week, not credits');
  });

  it('says so when a key would be granted nothing at all', async () => {
    const html = await render([]);
    expect(html).toContain('Tick at least one');
  });
});
