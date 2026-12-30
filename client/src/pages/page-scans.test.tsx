// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '@/components/search-console/test-utils';
import { csrf, setValue } from '@/components/ai-visibility/test-fixtures';

const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { default: PageScansPage } = await import('./page-scans');

const report = (id: string, url: string, over: object = {}) => ({
  id,
  url,
  status: 'complete',
  createdAt: new Date().toISOString(),
  finalScores: { overall: 91 },
  ...over,
});
const PAGE = 20;
const page = (from: number) => `/api/my-reports?limit=${PAGE}&offset=${from}`;
const reports = (list: object[], total = list.length): Reply => ({
  body: { reports: list, total },
});
const usage = (plan: string): Reply => ({ body: { plan, scansToday: 0, dailyCap: null } });

const DATA: Routes = {
  ...csrf,
  '/api/auth/user': { body: { id: 'u1', name: 'Ada', email: 'ada@example.com', plan: 'pro1' } },
  '/api/domains': { body: { domains: [{ id: '7', hostname: 'example.com', pausedAt: null }] } },
  '/api/usage': usage('pro3'),
  '/api/my-reports': reports([
    report('a', 'https://example.com/pricing'),
    report('b', 'https://www.example.org/', { status: 'failed', finalScores: null }),
  ]),
};

async function open(routes: Routes = {}) {
  window.history.pushState({}, '', '/dashboard/scans');
  const mock = stubFetch({ ...DATA, ...routes });
  await render(<PageScansPage />);
  return mock;
}
const rows = () => [
  ...document.querySelectorAll<HTMLAnchorElement>('[data-testid="report-row"] a'),
];
const search = () => document.querySelector<HTMLInputElement>('input[type="search"]');
const calls = (mock: ReturnType<typeof stubFetch>, method: string) =>
  mock.mock.calls.filter(([, init]) => init?.method === method).map(([url]) => String(url));
async function submit(url: string) {
  await setValue(document.querySelector('form input'), url);
  await act(async () => document.querySelector('form')!.requestSubmit());
  await settle();
}
async function openActions(name: string) {
  const trigger = buttonByName(`Actions for ${name}`)!;
  trigger.focus();
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  return trigger;
}
const menuItem = (name: string) =>
  [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.trim() === name);

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

describe('the scan form', () => {
  it('comes first, under the only h1', async () => {
    await open();
    expect([...document.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Page scans']);
    const form = document.querySelector('form')!;
    const order = form.compareDocumentPosition(rows()[0]);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(form.querySelector('button')?.textContent).toBe('Scan page');
    expect(pageText()).not.toMatch(/analy[sz]|domain/i);
  });

  it('opens the report of the new scan in the app', async () => {
    const mock = await open({ '/api/analyze': { body: { jobId: 'new1' } } });
    await submit('example.com/new');
    expect(calls(mock, 'POST')).toContain('/api/analyze');
    expect(window.location.pathname).toBe('/dashboard/report/new1');
  });

  it('opens the upgrade dialog when the scans of the day are used', async () => {
    await open({
      '/api/analyze': {
        status: 429,
        body: { code: 'SCAN_GUARDRAIL_REACHED', reason: 'user_daily_cap', plan: 'free' },
      },
    });
    await submit('example.com');
    expect(document.querySelector('[role="dialog"]')?.textContent).toMatch(/upgrade|plans/i);
    expect(window.location.pathname).toBe('/dashboard/scans');
  });

  it('shows another error under the field', async () => {
    await open({ '/api/analyze': { status: 400, body: { error: 'That address is private.' } } });
    await submit('example.com');
    expect(document.querySelector('form')?.textContent).toContain('That address is private.');
  });
});

describe('the list of scans', () => {
  it('links each scan to its report, with the score, the address and the state', async () => {
    await open();
    expect(rows().map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/report/a',
      '/dashboard/report/b',
    ]);
    const [first, second] = rows().map((a) => a.textContent);
    expect(first).toContain('91');
    expect(first).toContain('/pricing');
    expect(first).toContain('example.com');
    expect(second).toContain('example.org');
    expect(second).toContain('Failed');
    expect(pageText()).toContain('Today');
  });

  it('says that a scan was cancelled, and not that it still runs', async () => {
    const list = [report('c', 'https://example.com/c', { status: 'cancelled', finalScores: null })];
    await open({ '/api/my-reports': reports(list) });
    expect(rows()[0].textContent).toContain('Cancelled');
    expect(rows()[0].textContent).not.toContain('Scanning');
  });

  it('loads the next scans with a button', async () => {
    const all = Array.from({ length: 21 }, (_, i) => report(`r${i}`, `https://example.com/p${i}`));
    await open({
      [page(0)]: reports(all.slice(0, 20), 21),
      [page(20)]: reports(all.slice(20), 21),
    });
    expect(rows()).toHaveLength(20);
    await click(buttonByName('Show more'));
    expect(rows()).toHaveLength(21);
    expect(buttonByName('Show more')).toBeUndefined();
  });

  it('searches in all scans, also in those that are not loaded yet', async () => {
    const all = Array.from({ length: 45 }, (_, i) =>
      report(`r${i}`, `https://example.com/${i === 44 ? 'pricing' : `p${i}`}`),
    );
    const mock = await open({
      [page(0)]: reports(all.slice(0, 20), 45),
      [page(20)]: reports(all.slice(20, 40), 45),
      [page(40)]: reports(all.slice(40), 45),
    });
    await setValue(search(), 'Pricing');
    await vi.waitFor(() => expect(requestedPaths(mock)).toContain(page(40)));
    await settle();
    expect(rows().map((a) => a.getAttribute('href'))).toEqual(['/dashboard/report/r44']);
    await setValue(search(), 'nothing');
    expect(pageText()).toContain('No page scan matches');
  });

  it('stops the search after a failed request, and tries again on request', async () => {
    const all = Array.from({ length: 20 }, (_, i) => report(`r${i}`, `https://example.com/p${i}`));
    const mock = await open({
      [page(0)]: reports(all, 40),
      [page(20)]: { status: 500, body: {} },
    });
    await setValue(search(), 'pricing');
    await settle();
    await settle();
    expect(requestedPaths(mock).filter((path) => path === page(20))).toHaveLength(1);
    expect(pageText()).not.toContain('No page scan matches');
    await click(buttonByName('Try again'));
    expect(requestedPaths(mock).filter((path) => path === page(20))).toHaveLength(2);
  });

  it('says so when it does not load', async () => {
    await open({ '/api/my-reports': { status: 500, body: {} } });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'We could not load your page scans',
    );
    expect(buttonByName('Try again')).toBeDefined();
    expect(pageText()).not.toContain('No page scans yet');
  });

  it('says that there are no scans yet, without a search field', async () => {
    await open({ '/api/my-reports': reports([]) });
    expect(pageText()).toContain('No page scans yet');
    expect(search()).toBeNull();
  });
});

describe('the actions of a scan', () => {
  it('copy the public address', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator), { clipboard: { writeText } }),
    );
    await open();
    await openActions('example.com/pricing');
    await click(menuItem('Copy link'));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/report/a`);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Link copied' }));
  });

  it('ask first, and then delete', async () => {
    const mock = await open({ '/api/report/a': { body: { success: true } } });
    await openActions('example.com/pricing');
    await click(menuItem('Delete'));
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'example.com/pricing',
      ),
    );
    expect(calls(mock, 'DELETE')).toEqual([]);
    const before = requestedPaths(mock).filter((p) => p.startsWith('/api/my-reports')).length;
    await click(buttonByName('Delete scan'));
    expect(calls(mock, 'DELETE')).toEqual(['/api/report/a']);
    const after = requestedPaths(mock).filter((p) => p.startsWith('/api/my-reports')).length;
    expect(after).toBeGreaterThan(before);
  });

  it('give the focus back when the person keeps the scan', async () => {
    const mock = await open();
    const trigger = await openActions('example.com/pricing');
    await click(menuItem('Delete'));
    await vi.waitFor(() => expect(buttonByName('Cancel')).toBeDefined());
    await click(buttonByName('Cancel'));
    expect(calls(mock, 'DELETE')).toEqual([]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('keep the scan and say so when the delete fails', async () => {
    await open({ '/api/report/a': { status: 500, body: {} } });
    await openActions('example.com/pricing');
    await click(menuItem('Delete'));
    await vi.waitFor(() => expect(buttonByName('Delete scan')).toBeDefined());
    await click(buttonByName('Delete scan'));
    expect(rows()).toHaveLength(2);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
  });
});

describe('a person without a site', () => {
  it('can add one here', async () => {
    await open({ '/api/domains': { body: { domains: [] } } });
    expect(pageText()).toContain('Scan a whole site');
    await click(buttonByName('Add a site'));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Add a site');
  });

  it('is only told so when the list of sites says it', async () => {
    await open();
    expect(buttonByName('Add a site')).toBeUndefined();
    cleanup();
    await open({ '/api/domains': { status: 500, body: {} } });
    expect(buttonByName('Add a site')).toBeUndefined();
  });
});
