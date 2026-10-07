import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { SkipLink, focusMain } from './skip-link';

function fakeMain(tabindex: string | null = null) {
  const attrs = new Map<string, string>(tabindex === null ? [] : [['tabindex', tabindex]]);
  return {
    attrs,
    hasAttribute: (n: string) => attrs.has(n),
    setAttribute: (n: string, v: string) => void attrs.set(n, v),
    focus: vi.fn(),
  };
}

describe('SkipLink', () => {
  it('renders on the server as a visually hidden link', () => {
    const html = renderToString(<SkipLink />);
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('sr-only');
    expect(html).toContain('Skip to content');
  });
});

describe('focusMain', () => {
  it('focuses <main> and makes it focusable without adding it to the Tab order', () => {
    const main = fakeMain();
    const event = { preventDefault: vi.fn() };
    expect(focusMain(event, { querySelector: () => main })).toBe(true);
    expect(main.attrs.get('tabindex')).toBe('-1');
    expect(main.focus).toHaveBeenCalledOnce();
    expect(event.preventDefault).toHaveBeenCalledOnce();
  });

  it('keeps an existing tabindex', () => {
    const main = fakeMain('0');
    focusMain({ preventDefault: vi.fn() }, { querySelector: () => main });
    expect(main.attrs.get('tabindex')).toBe('0');
  });

  it('falls back to the <h1> on a page without <main>', () => {
    const h1 = fakeMain();
    const doc = { querySelector: (sel: 'main' | 'h1') => (sel === 'h1' ? h1 : null) };
    expect(focusMain({ preventDefault: vi.fn() }, doc)).toBe(true);
    expect(h1.focus).toHaveBeenCalledOnce();
  });

  it('leaves the link to the browser when the page has neither', () => {
    const event = { preventDefault: vi.fn() };
    expect(focusMain(event, { querySelector: () => null })).toBe(false);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
