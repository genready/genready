import http from 'http';
import type { AddressInfo } from 'net';
import { ApiError } from '@google/genai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stopScanWaits, withScanStop } from '../../../utils/scanStop';
import { GeminiProvider } from './gemini';

const KEY = 'placeholder-key';
const PER_MINUTE = 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier';
const PER_DAY = 'GenerateRequestsPerDayPerProjectPerModel-FreeTier';

/** An error as the SDK throws it: the message is the answer of Google as JSON text. */
function googleError(status: number, details: unknown = []) {
  const message = JSON.stringify({ error: { code: status, message: `No ${KEY}`, details } });
  return new ApiError({ status, message });
}
function limit(quotaIds: string[], retryDelay?: string) {
  return googleError(429, [
    { '@type': 'type.googleapis.com/google.rpc.Help', links: [{ url: 'https://ai.google.dev' }] },
    {
      '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
      violations: quotaIds.map((quotaId) => ({ quotaId, quotaValue: '15' })),
    },
    ...(retryDelay ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay }] : []),
  ]);
}

const generateContent = vi.fn();
const provider = new GeminiProvider(KEY);
(provider as unknown as { client: unknown }).client = { models: { generateContent } };

/** Starts a request and notes when it ends, in seconds of the fake clock. */
function ask(from = provider) {
  const start = Date.now();
  const end = { text: '', reason: '', message: '', seconds: -1 };
  const done = from.generateCustomAnalysis('text', '{{content}}').then(
    (text) => Object.assign(end, { text }),
    (error) => Object.assign(end, { reason: error.reason, message: error.message }),
  );
  void done.then(() => (end.seconds = (Date.now() - start) / 1000));
  return end;
}
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  generateContent.mockReset().mockResolvedValue({ text: 'answer' });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a limit per minute', () => {
  it.each([
    ['34s', 34],
    ['7.5s', 7.5],
    [undefined, 15],
    ['soon', 15],
    ['0s', 1],
  ])('with the time %s: tries again after %d seconds', async (retryDelay, seconds) => {
    generateContent.mockRejectedValueOnce(limit([PER_MINUTE], retryDelay));
    const end = ask();
    await pass(seconds - 0.1);
    expect(generateContent).toHaveBeenCalledTimes(1);
    await pass(0.1);
    expect(end).toMatchObject({ text: 'answer', seconds });
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it('never comes back before the time that Google named', async () => {
    vi.mocked(Math.random).mockReturnValue(0.5);
    generateContent.mockRejectedValueOnce(limit([PER_MINUTE], '10s'));
    const end = ask();
    await pass(60);
    expect(end.seconds).toBe(10.5);
  });

  it('gives the error at once when the wait does not fit', async () => {
    generateContent.mockRejectedValue(limit([PER_MINUTE], '81s'));
    const end = ask();
    await pass(0);
    expect(end).toMatchObject({ reason: 'limit_reached', seconds: 0 });
  });

  it('keeps all tries and waits within the 90 seconds of one request', async () => {
    generateContent.mockRejectedValue(limit([PER_MINUTE], '30s'));
    const end = ask();
    await pass(90);
    expect(end).toMatchObject({ reason: 'limit_reached', seconds: 60 });
    const timeouts = generateContent.mock.calls.map(([{ config }]) => config.httpOptions.timeout);
    expect(timeouts).toEqual([90_000, 60_000, 30_000]);
  });

  it('does not send request after request when the named time is short', async () => {
    generateContent.mockRejectedValue(limit([PER_MINUTE], '0.1s'));
    const end = ask();
    await pass(90);
    expect(end.reason).toBe('limit_reached');
    expect(generateContent).toHaveBeenCalledTimes(6);
  });
});

describe('an error that a second try does not help', () => {
  it.each([
    ['a limit per day', limit([PER_DAY], '20s'), 'limit_reached'],
    ['a limit per minute and one per day', limit([PER_MINUTE, PER_DAY], '20s'), 'limit_reached'],
    ['a limit without a name', googleError(429), 'limit_reached'],
    [
      'a limit that is no JSON',
      new ApiError({ status: 429, message: PER_MINUTE }),
      'limit_reached',
    ],
    ['JSON in another shape', googleError(429, { quotaId: PER_MINUTE }), 'limit_reached'],
    ['JSON null', new ApiError({ status: 429, message: 'null' }), 'limit_reached'],
    ['HTTP 504', googleError(504), 'error'],
    ['HTTP 500', googleError(500), 'error'],
    ['HTTP 401', googleError(401), 'key_refused'],
    ['no answer', new TypeError('fetch failed'), 'error'],
  ])('%s: one request', async (_name, error, reason) => {
    generateContent.mockRejectedValue(error);
    const end = ask();
    await pass(90);
    expect(end).toMatchObject({ reason, seconds: 0 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });
});

describe('HTTP 503', () => {
  it('tries again after 2 and 5 seconds, then gives the error', async () => {
    generateContent.mockRejectedValue(googleError(503));
    const end = ask();
    await pass(90);
    expect(end).toMatchObject({ reason: 'error', seconds: 7 });
    expect(generateContent).toHaveBeenCalledTimes(3);
  });

  it('gives the answer of a later try, also for the structured analysis', async () => {
    generateContent
      .mockRejectedValueOnce(googleError(503))
      .mockResolvedValueOnce({ text: '{"llm_inferred_site_type":"Blog"}' });
    const result = provider.analyzeContent({ textContent: 'text' });
    await pass(2);
    expect((await result).llm_inferred_site_type).toBe('Blog');
  });
});

describe('a scan that ends early', () => {
  it('gives the error at once and sends no new request', async () => {
    generateContent.mockRejectedValue(limit([PER_MINUTE], '30s'));
    let end!: ReturnType<typeof ask>;
    await withScanStop('job', async () => {
      end = ask();
      await pass(5);
      stopScanWaits('another job');
      await pass(5);
      expect(end.seconds).toBe(-1);
      stopScanWaits('job');
      await pass(0);
    });
    expect(end).toMatchObject({ reason: 'limit_reached', seconds: 10 });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it('promises no next try in the log when it was stopped during the first one', async () => {
    generateContent.mockImplementationOnce(async () => {
      stopScanWaits('job');
      throw limit([PER_MINUTE], '30s');
    });
    let end!: ReturnType<typeof ask>;
    await withScanStop('job', async () => {
      end = ask();
      await pass(0);
    });
    expect(end).toMatchObject({ reason: 'limit_reached', seconds: 0 });
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('ends a second try that is running, but not a first one', async () => {
    generateContent.mockRejectedValueOnce(googleError(503)).mockImplementationOnce(
      ({ config }) =>
        new Promise((_resolve, reject) => {
          config.abortSignal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    let end!: ReturnType<typeof ask>;
    await withScanStop('job', async () => {
      end = ask();
      await pass(10);
      stopScanWaits('job');
      await pass(0);
    });
    expect(generateContent.mock.calls[0][0].config.abortSignal).toBeUndefined();
    expect(end).toMatchObject({ reason: 'error', seconds: 10 });
    expect(end.message).toContain('HTTP 503');
  });
});

it('writes a short log line, and no key or answer of Google', async () => {
  generateContent.mockRejectedValue(limit([PER_MINUTE], '30s'));
  const end = ask();
  await pass(90);
  expect(vi.mocked(console.warn).mock.calls).toEqual([
    ['Google Gemini answered with HTTP 429. The next try is in 30 s.'],
    ['Google Gemini answered with HTTP 429. The next try is in 30 s.'],
  ]);
  expect(end.message).toContain('No [key]');
  expect(end.message).not.toContain(KEY);
});

it('reads the error that the SDK makes from a real HTTP answer', async () => {
  vi.useRealTimers();
  let requests = 0;
  const server = http.createServer((_req, res) => {
    const isFirst = ++requests === 1;
    res.writeHead(isFirst ? 429 : 200, { 'Content-Type': 'application/json; charset=UTF-8' });
    const answer = { candidates: [{ content: { parts: [{ text: 'answer' }] } }] };
    res.end(isFirst ? limit([PER_MINUTE], '0.5s').message : JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  vi.stubEnv(
    'GOOGLE_GEMINI_BASE_URL',
    `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  );
  try {
    const real = new GeminiProvider(KEY);
    expect(await real.generateCustomAnalysis('text', '{{content}}')).toBe('answer');
    expect(requests).toBe(2);
  } finally {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    server.close();
  }
});

describe('a server that stops', () => {
  it('ends the waits of all scans, and a scan that starts later does not wait', async () => {
    generateContent.mockRejectedValue(limit([PER_MINUTE], '30s'));
    // New modules: they keep the fact that the server stops, and other tests must not see it.
    vi.resetModules();
    const scans = await import('../../../utils/scanStop');
    const { GeminiProvider: Provider } = await import('./gemini');
    const own = new Provider(KEY);
    (own as unknown as { client: unknown }).client = { models: { generateContent } };

    let running!: ReturnType<typeof ask>;
    let late!: ReturnType<typeof ask>;
    await scans.withScanStop('running', async () => {
      running = ask(own);
      await pass(5);
      scans.stopAllScanWaits();
      await pass(0);
    });
    await scans.withScanStop('late', async () => {
      late = ask(own);
      await pass(0);
    });
    expect(running).toMatchObject({ reason: 'limit_reached', seconds: 5 });
    expect(late).toMatchObject({ reason: 'limit_reached', seconds: 0 });
    expect(generateContent).toHaveBeenCalledTimes(2);
  });
});
