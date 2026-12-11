/**
 * Test helpers for the Search Console components: a fetch stub that answers
 * by path, and a jsdom render inside a fresh QueryClient. Imported by the
 * colocated *.test.tsx files only.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';

export interface Reply {
  status?: number;
  body: unknown;
}

/** Path (without the query string, or with it for an exact match) to a reply. */
export type Routes = Record<string, Reply>;

export function ok<T>(data: T): Reply {
  return { body: { success: true, data } };
}

export const notFound: Reply = {
  status: 404,
  body: { success: false, error: { code: 'NOT_FOUND', message: 'There is no API endpoint.' } },
};

/** Configured on the server but switched off with SEARCH_CONSOLE_ENABLED. */
export const disabled: Reply = {
  status: 404,
  body: {
    success: false,
    error: { code: 'SEARCH_CONSOLE_DISABLED', message: 'Search Console is turned off.' },
  },
};

export const planRequired: Reply = {
  status: 403,
  body: { success: false, error: { code: 'PLAN_REQUIRED', message: 'Paid plans only.' } },
};

/** Stub fetch. Returns the mock, so a test can read which URLs were asked for. */
export function stubFetch(routes: Routes) {
  // The second parameter types mock.calls[n][1] for the tests that read the request.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const mock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const reply = routes[url.pathname + url.search] ?? routes[url.pathname] ?? notFound;
    return new Response(JSON.stringify(reply.body), {
      status: reply.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

/** The paths fetch was called with, query string included. */
export function requestedPaths(mock: ReturnType<typeof stubFetch>): string[] {
  return mock.mock.calls.map(([input]) => {
    const url = new URL(String(input), 'http://localhost');
    return url.pathname + url.search;
  });
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

export async function render(node: ReactNode): Promise<HTMLDivElement> {
  host = document.createElement('div');
  document.body.appendChild(host);
  const r = createRoot(host);
  root = r;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => r.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await settle();
  return host;
}

/** Let pending fetches and the renders they cause finish. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

export function cleanup(): void {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.clearAllMocks();
}

/** The visible text of the whole document, whitespace collapsed. */
export function pageText(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ');
}

export function buttonByName(name: string | RegExp): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => {
    const label = b.getAttribute('aria-label') ?? b.textContent ?? '';
    return typeof name === 'string' ? label.trim() === name : name.test(label);
  });
}

export async function click(el: Element | undefined): Promise<void> {
  if (!el) throw new Error('element not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}
