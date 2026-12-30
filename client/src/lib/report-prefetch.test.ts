import { afterEach, describe, it, expect, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { prefetchReport, reportIdFromPath, reportStatusPollInterval } from './report-prefetch';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
}

describe('reportIdFromPath', () => {
  it('finds the job id on both report URLs', () => {
    expect(reportIdFromPath('/report/abc-123')).toBe('abc-123');
    expect(reportIdFromPath('/dashboard/report/abc-123/')).toBe('abc-123');
  });

  it('ignores everything else', () => {
    for (const p of ['/', '/report', '/reports/abc', '/report/abc/extra', '/print/report/abc']) {
      expect(reportIdFromPath(p), p).toBeNull();
    }
  });
});

describe('reportStatusPollInterval', () => {
  // TanStack Query v5 hands refetchInterval the query, not its data. Reading
  // `.status` off the query kept a finished report polling every 3 s forever.
  it('stops once the status is terminal', () => {
    const at = (status?: string) => reportStatusPollInterval(status ? { status } : undefined);
    expect(at('complete')).toBe(false);
    expect(at('failed')).toBe(false);
    // Stopped with POST /api/v1/reports/:id/cancel. It never starts again.
    expect(at('cancelled')).toBe(false);
    expect(at('processing')).toBe(3000);
    expect(at()).toBe(3000);
  });
});

describe('prefetchReport', () => {
  it('starts the status and the full report together, not one after the other', async () => {
    const status = deferred<{ status: string }>();
    const fetchStatus = vi.fn(() => status.promise);
    const fetchReport = vi.fn(async () => ({ id: 'r1' }));
    const done = prefetchReport(client(), 'r1', { fetchStatus, fetchReport });

    await Promise.resolve();
    expect(fetchStatus).toHaveBeenCalledTimes(1);
    // The old page only asked for the report after the status came back.
    expect(fetchReport).toHaveBeenCalledTimes(1);

    status.resolve({ status: 'complete' });
    await done;
  });

  it('caches a finished report under the keys the report page reads', async () => {
    const qc = client();
    await prefetchReport(qc, 'r1', {
      fetchStatus: async () => ({ status: 'complete' }),
      fetchReport: async () => ({ id: 'r1', overall: 72 }),
    });
    expect(qc.getQueryData(['/api/report/status', 'r1'])).toEqual({ status: 'complete' });
    expect(qc.getQueryData(['/api/report', 'r1'])).toEqual({ id: 'r1', overall: 72 });
  });

  it('keeps a failed report too, since the page shows it once the status is terminal', async () => {
    const qc = client();
    await prefetchReport(qc, 'r1', {
      fetchStatus: async () => ({ status: 'failed' }),
      fetchReport: async () => ({ id: 'r1', status: 'failed' }),
    });
    expect(qc.getQueryData(['/api/report', 'r1'])).toEqual({ id: 'r1', status: 'failed' });
  });

  it('drops a report fetched while the scan was still running', async () => {
    // Cached data never goes stale here (staleTime: Infinity), so a partial
    // report left in the cache would be shown as the final one.
    const qc = client();
    await prefetchReport(qc, 'r1', {
      fetchStatus: async () => ({ status: 'processing' }),
      fetchReport: async () => ({ id: 'r1', partial: true }),
    });
    expect(qc.getQueryData(['/api/report/status', 'r1'])).toEqual({ status: 'processing' });
    expect(qc.getQueryState(['/api/report', 'r1'])).toBeUndefined();
  });

  it('drops the report when the status cannot be read, and never rejects', async () => {
    const qc = client();
    await expect(
      prefetchReport(qc, 'r1', {
        fetchStatus: async () => Promise.reject(new Error('offline')),
        fetchReport: async () => ({ id: 'r1' }),
      }),
    ).resolves.toBeUndefined();
    expect(qc.getQueryState(['/api/report', 'r1'])).toBeUndefined();
  });
});

// The page asks the same question later. Without the session id the early answer
// said that a scan from before the sign-in belongs to nobody.
describe('the early request of the page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the session id of the browser with the status', async () => {
    const fetch = vi.fn(async (_input: string, _init?: RequestInit) =>
      Response.json({ status: 'complete' }),
    );
    vi.stubGlobal('fetch', fetch);
    await prefetchReport(client(), 'r1');
    const status = fetch.mock.calls.find(([input]) => input === '/api/report/r1/status');
    expect(new Headers(status?.[1]?.headers).get('x-session-id')).toBeTruthy();
  });
});
