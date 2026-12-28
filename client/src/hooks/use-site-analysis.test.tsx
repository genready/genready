// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '@/components/search-console/test-utils';
import { useRescan, useSiteAnalysis } from './use-domains';

const RUN = '/api/site-analyses/r1';
const answer = (status: string): Reply => ({
  body: { siteAnalysis: { id: 'r1', status }, pages: [] },
});
const down: Reply = { status: 500, body: { message: 'Down' } };
const gone: Reply = { status: 404, body: { message: 'Gone' } };

function Probe({ keepTrying }: { keepTrying?: boolean }) {
  const { data, isError } = useSiteAnalysis('r1', { keepTrying });
  return <p>{`${data?.siteAnalysis.status ?? 'nothing'} ${isError ? 'error' : 'ok'}`}</p>;
}

let routes: Routes;
let fetch: ReturnType<typeof stubFetch>;
const asked = () => requestedPaths(fetch).length;
/** In steps, so that each request has its answer before the next one is due. */
async function wait(seconds: number) {
  for (let i = 0; i < seconds; i++) {
    act(() => void vi.advanceTimersByTime(1000));
    await settle();
  }
}

async function open(first: Reply, keepTrying?: boolean) {
  routes = { [RUN]: first };
  fetch = stubFetch(routes);
  await render(<Probe keepTrying={keepTrying} />);
}

// Only the clock of the polling: the answers come in real time.
beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('how often a site scan is asked for', () => {
  it('every 2 seconds while it runs, and no more when it is complete', async () => {
    await open(answer('analyzing'));
    const before = asked();
    await wait(4);
    expect(asked()).toBe(before + 2);
    routes[RUN] = answer('complete');
    await wait(2);
    const atTheEnd = asked();
    await wait(30);
    expect(asked()).toBe(atTheEnd);
  });

  it('a running scan recovers after a failed request, and is asked for less often until then', async () => {
    await open(answer('analyzing'));
    routes[RUN] = down;
    await wait(2);
    expect(document.body.textContent).toBe('analyzing error');
    const failed = asked();
    await wait(4);
    expect(asked()).toBe(failed);
    routes[RUN] = answer('analyzing');
    await wait(1);
    expect(document.body.textContent).toBe('analyzing ok');
    const recovered = asked();
    await wait(2);
    expect(asked()).toBe(recovered + 1);
  });

  it('a first request that fails is the last one: the page has "Try again"', async () => {
    await open(down);
    expect(document.body.textContent).toBe('nothing error');
    await wait(30);
    expect(asked()).toBe(1);
  });

  it('a caller that knows that the scan runs keeps trying after a failed first request', async () => {
    await open(down, true);
    routes[RUN] = answer('analyzing');
    await wait(5);
    expect(document.body.textContent).toBe('analyzing ok');
  });

  it('a scan that is gone is not asked for again', async () => {
    await open(answer('analyzing'));
    routes[RUN] = gone;
    await wait(2);
    const failed = asked();
    await wait(30);
    expect(asked()).toBe(failed);
  });
});

describe('how often a re-scan is asked for', () => {
  const RESCAN = `${RUN}/rescan`;
  const rescan = (status: string): Reply => ({ body: { status, domainId: 'd1', pages: [] } });
  function RescanProbe() {
    const { data, isError } = useRescan('r1');
    return <p>{`${data?.status ?? 'nothing'} ${isError ? 'error' : 'ok'}`}</p>;
  }
  async function openRescan(first: Reply) {
    routes = { [RESCAN]: first };
    fetch = stubFetch(routes);
    await render(<RescanProbe />);
  }

  it('less often after a failed request, until an answer comes', async () => {
    await openRescan(rescan('analyzing'));
    routes[RESCAN] = down;
    await wait(3);
    expect(document.body.textContent).toBe('analyzing error');
    const failed = asked();
    await wait(4);
    expect(asked()).toBe(failed);
    routes[RESCAN] = rescan('analyzing');
    await wait(1);
    expect(document.body.textContent).toBe('analyzing ok');
  });

  it('no more when it is gone', async () => {
    await openRescan(rescan('analyzing'));
    routes[RESCAN] = gone;
    await wait(3);
    const failed = asked();
    await wait(30);
    expect(asked()).toBe(failed);
  });

  it('goes on after a first request that fails: the page has no "Try again"', async () => {
    await openRescan(down);
    routes[RESCAN] = rescan('analyzing');
    await wait(5);
    expect(document.body.textContent).toBe('analyzing ok');
  });
});
