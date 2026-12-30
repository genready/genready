// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Router } from 'wouter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/header', () => ({ Header: () => null }));
vi.mock('@/components/footer', () => ({ Footer: () => null }));

import HelpList from '@/pages/help-list';
import { DocsShell } from './docs-shell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
const show = (node: React.ReactNode) => act(async () => root.render(<Router>{node}</Router>));
const topic = (id: string) =>
  box.querySelector<HTMLElement>(`nav[aria-label="Docs and help"] li[data-topic="${id}"] a`)!;

const ARTICLE = {
  id: 'a',
  slug: 'a',
  title: 'Dates',
  excerpt: null,
  category: 'help',
  helpCategory: 'freshness',
  helpOrder: 0,
  status: 'published',
  publishedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
};

describe('the frame of docs and help', () => {
  it('closes the search before the browser goes to a topic', async () => {
    window.history.replaceState({}, '', '/help');
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
    client.setQueryData(['/api/articles', 'help'], { articles: [ARTICLE], total: 1 });
    await show(
      <QueryClientProvider client={client}>
        <HelpList />
      </QueryClientProvider>,
    );
    const search = box.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(search, 'dates');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(document.getElementById('freshness')).toBeNull();
    // The default action of the click needs the topic, so it must be there in the same event.
    let there = false;
    window.addEventListener(
      'click',
      () => {
        there = document.getElementById('freshness') !== null;
      },
      { once: true },
    );
    await act(async () => topic('freshness').click());
    expect(there).toBe(true);
    expect(search.value).toBe('');
  });

  it('marks the part that the reader sees, also after a jump over other parts', async () => {
    const tops: Record<string, number> = { one: 40, two: 600, three: 1200 };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return { top: tops[this.id] ?? 0 } as DOMRect;
    });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
      run(0);
      return 0;
    });
    const parts = Object.keys(tops).map((id) => ({ id, label: id }));
    await show(
      <DocsShell current="/docs/api" onThisPage={parts}>
        {parts.map(({ id }) => (
          <section key={id} id={id} />
        ))}
      </DocsShell>,
    );
    const open = () => box.querySelector('nav[aria-label="On this page"] [aria-current]');
    expect(open()?.textContent).toBe('one');
    Object.assign(tops, { one: -1500, two: -900, three: 96 });
    await act(async () => window.dispatchEvent(new Event('scroll')));
    expect(open()?.textContent).toBe('three');
  });

  it('has the parts in a closed menu too, for a window without the third column', async () => {
    const parts = ['one', 'two'].map((id) => ({ id, label: `Part ${id}` }));
    await show(
      <DocsShell current="/docs/api" onThisPage={parts}>
        Text
      </DocsShell>,
    );
    const menu = box.querySelector('details')!;
    expect(menu.className).toContain('xl:hidden');
    expect(menu.open).toBe(false);
    // The Markdown for AI agents is the text of <main>.
    expect(menu.closest('main')).toBeNull();
    expect(menu.querySelector('summary')?.textContent).toBe('On this page');
    const links = [...menu.querySelectorAll('a')];
    expect(links.map((a) => [a.getAttribute('href'), a.textContent])).toEqual([
      ['#one', 'Part one'],
      ['#two', 'Part two'],
    ]);
    // It closes before the browser goes to the part, so the part does not move after the jump.
    menu.open = true;
    let openAtJump = true;
    window.addEventListener('click', () => (openAtJump = menu.open), { once: true });
    await act(async () => links[1].click());
    expect(openAtJump).toBe(false);
  });

  it('has no menu for a page with one part', async () => {
    await show(
      <DocsShell current="/support" onThisPage={[{ id: 'one', label: 'One' }]}>
        Text
      </DocsShell>,
    );
    expect(box.querySelector('details')).toBeNull();
  });

  it('scrolls the index to the open article', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.getAttribute('aria-current') === 'page' ? 900 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
    await show(
      <DocsShell current="/help/a" article={{ slug: 'a', topic: 'freshness', siblings: [ARTICLE] }}>
        Text
      </DocsShell>,
    );
    const list = box.querySelector('nav[aria-label="Docs and help"]')!.parentElement!;
    expect(list.scrollTop).toBe(600);
  });
});
