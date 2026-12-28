// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { buttonByName, cleanup, render, settle } from '@/components/search-console/test-utils';
import { setValue } from '@/components/ai-visibility/test-fixtures';

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const { ReportList } = await import('./report-list');

const TOTAL = 45;
const DELETED = 'r3';

/** Answers for /api/my-reports wait in `waiting` while the server is slow. */
interface SlowServer {
  isSlow: boolean;
  failsLists: boolean;
  waiting: (() => void)[];
}
let server: SlowServer;

/** A server with 45 reports that keeps its state, as the real one. */
function startServer() {
  let reports = Array.from({ length: TOTAL }, (_, i) => ({
    id: `r${i}`,
    url: `https://example.com/p${i}`,
    status: 'complete',
    createdAt: new Date().toISOString(),
    finalScores: { overall: 91 },
  }));
  server = { isSlow: false, failsLists: false, waiting: [] };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (init?.method === 'DELETE') {
      reports = reports.filter(({ id }) => id !== url.pathname.split('/').pop());
      return json({ success: true });
    }
    if (url.pathname !== '/api/my-reports') return json({ csrfToken: 't', token: 't' });
    // The answer is the state at the time of the request, also when it comes late.
    const from = Number(url.searchParams.get('offset'));
    const answer = server.failsLists
      ? json({}, 500)
      : json({ reports: reports.slice(from, from + 20), total: reports.length });
    if (server.isSlow) await new Promise<void>((resolve) => server.waiting.push(resolve));
    return answer;
  });
}

/** Lets every answer through, also those of the requests that follow. */
async function answerAll() {
  for (let i = 0; i < 12; i++) {
    server.waiting.splice(0).forEach((resolve) => resolve());
    await settle();
  }
}

const ids = () =>
  [...document.querySelectorAll('[data-testid="report-row"] a')].map((a) =>
    a.getAttribute('href')!.slice(1),
  );
const withoutDeleted = (count: number) =>
  Array.from({ length: count + 1 }, (_, i) => `r${i}`).filter((id) => id !== DELETED);
const search = (text: string) =>
  setValue(document.querySelector<HTMLInputElement>('input[type="search"]'), text);

async function clickNow(name: string) {
  await act(async () => buttonByName(name)!.click());
}

async function deleteReport() {
  const trigger = buttonByName(`Actions for example.com/p${DELETED.slice(1)}`)!;
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (el) => el.textContent?.trim() === 'Delete',
  )!;
  await act(async () => item.click());
  await vi.waitFor(() => expect(buttonByName('Delete scan')).toBeDefined());
  await clickNow('Delete scan');
  await settle();
}

beforeEach(async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  startServer();
  await render(<ReportList hrefOf={(id) => `/${id}`} />);
  expect(ids()).toHaveLength(20);
});
afterEach(cleanup);

describe('a deleted scan stays away, and no other scan gets lost', () => {
  it('when "Show more" comes right after it', async () => {
    server.isSlow = true;
    await deleteReport();
    expect(ids()).not.toContain(DELETED);
    // The list loads again. More pages must wait for that.
    expect(buttonByName('Show more')?.disabled).toBe(true);
    await clickNow('Show more');
    await answerAll();
    await clickNow('Show more');
    await answerAll();
    expect(ids()).toEqual(withoutDeleted(40));
  });

  it('when a search starts right after it', async () => {
    server.isSlow = true;
    await deleteReport();
    await search('example.com/p');
    await answerAll();
    expect(ids()).toEqual(withoutDeleted(TOTAL - 1));
  });

  it('when a search loads the older scans at that time', async () => {
    server.isSlow = true;
    await search('example.com/p');
    expect(server.waiting).toHaveLength(1);
    await deleteReport();
    await answerAll();
    expect(ids()).toEqual(withoutDeleted(TOTAL - 1));
  });

  it('when the list does not load again', async () => {
    server.failsLists = true;
    await deleteReport();
    expect(ids()).toEqual(withoutDeleted(19));
  });
});
