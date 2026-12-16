import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_ENGINES, type AiEngine } from '../../../../shared/aiTracking';
import { createCloroVendor } from './cloro';
import { isEmptyAnswer, VendorError, type VendorAnswer, type VendorTask } from './types';

const KEY = 'test-key-1234';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | null | undefined;
}

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers });
}

function fakeFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { impl, calls };
}

function vendorWith(handler: (call: Call) => Response | Promise<Response>) {
  const f = fakeFetch(handler);
  const vendor = createCloroVendor({ apiKey: KEY, fetchImpl: f.impl });
  return { vendor, calls: f.calls };
}

function task(engine: AiEngine, over: Partial<VendorTask> = {}): VendorTask {
  return {
    key: `k-${engine}`,
    engine,
    prompt: 'What is llms.txt?',
    searchQuery: 'llms.txt',
    country: 'US',
    language: 'en',
    priority: 3,
    ...over,
  };
}

/** Poll body for one fixture, as the vendor returns it. */
function pollBody(name: string): Response {
  return reply(200, fixture(name));
}

function batchOk(tasks: VendorTask[], taskType: Record<string, string> = {}) {
  return {
    success: true,
    summary: { total: tasks.length, succeeded: tasks.length, failed: 0 },
    results: tasks.map((t, index) => ({
      success: true,
      index,
      task: {
        id: `id-${t.key}`,
        taskType: taskType[t.engine] ?? 'CHATGPT',
        status: 'QUEUED',
        priority: t.priority,
        createdAt: '2026-12-15T19:00:00.000Z',
        latencyMs: null,
        idempotencyKey: t.key,
      },
      credits: { creditsToCharge: 5, creditsCharged: null },
    })),
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('cloro vendor: submit', () => {
  it('maps each engine to its task type and payload', async () => {
    const tasks = AI_ENGINES.map((e) => task(e));
    const { vendor, calls } = vendorWith(() => reply(200, batchOk(tasks)));
    await vendor.submit(tasks);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.cloro.dev/v1/async/task/batch');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    // The batch endpoint takes a bare array (verified on the live API 2026-12-15), not { tasks: [...] }.
    expect(calls[0].body).toEqual([
      {
        taskType: 'CHATGPT',
        payload: { prompt: 'What is llms.txt?', country: 'US' },
        idempotencyKey: 'k-chatgpt',
        priority: 3,
      },
      {
        taskType: 'GOOGLE',
        payload: {
          query: 'llms.txt',
          country: 'US',
          hl: 'en',
          include: { aioverview: { markdown: true } },
        },
        idempotencyKey: 'k-aioverview',
        priority: 3,
      },
      {
        taskType: 'AIMODE',
        payload: {
          prompt: 'What is llms.txt?',
          country: 'US',
          hl: 'en',
          include: { markdown: true },
        },
        idempotencyKey: 'k-aimode',
        priority: 3,
      },
      {
        taskType: 'GEMINI',
        payload: { prompt: 'What is llms.txt?', country: 'US', include: { markdown: true } },
        idempotencyKey: 'k-gemini',
        priority: 3,
      },
    ]);
  });

  it('omits hl when the language is null', async () => {
    const tasks = [task('aioverview', { language: null }), task('aimode', { language: null })];
    const { vendor, calls } = vendorWith(() => reply(200, batchOk(tasks)));
    await vendor.submit(tasks);
    const sent = calls[0].body as { payload: Record<string, unknown> }[];
    expect(sent[0].payload).not.toHaveProperty('hl');
    expect(sent[1].payload).not.toHaveProperty('hl');
  });

  it('returns the task id and credits, matched by key and not by position', async () => {
    const tasks = [task('chatgpt'), task('gemini'), task('aimode')];
    const body = batchOk(tasks);
    body.results.reverse(); // the vendor lists them in another order
    body.results[0].credits.creditsToCharge = 4;
    const { vendor } = vendorWith(() => reply(200, body));
    const out = await vendor.submit(tasks);
    expect(out.map((r) => r.key)).toEqual(['k-chatgpt', 'k-gemini', 'k-aimode']);
    expect(out[0]).toEqual({
      key: 'k-chatgpt',
      ok: true,
      taskId: 'id-k-chatgpt',
      creditsToCharge: 5,
    });
    expect(out[2]).toEqual({
      key: 'k-aimode',
      ok: true,
      taskId: 'id-k-aimode',
      creditsToCharge: 4,
    });
  });

  it('matches a failed task by its index, and a missing task is ok false', async () => {
    const tasks = [task('chatgpt'), task('gemini'), task('aimode')];
    const body = {
      success: true,
      summary: { total: 3, succeeded: 1, failed: 1 },
      results: [
        batchOk(tasks).results[0],
        {
          success: false,
          index: 1,
          error: { code: 'INSUFFICIENT_CREDITS', message: 'Insufficient credits', timestamp: 'x' },
        },
      ],
    };
    const { vendor } = vendorWith(() => reply(200, body));
    const out = await vendor.submit(tasks);
    expect(out[0]).toMatchObject({ key: 'k-chatgpt', ok: true });
    expect(out[1]).toEqual({ key: 'k-gemini', ok: false, error: 'out_of_credits' });
    expect(out[2]).toEqual({ key: 'k-aimode', ok: false, error: 'missing_result' });
  });

  it.each([
    ['INSUFFICIENT_CREDITS', 'out_of_credits'],
    ['BILLING_SUSPENDED', 'out_of_credits'],
    ['RATE_LIMIT_EXCEEDED', 'try_later'],
    ['CONCURRENCY_LIMIT_EXCEEDED', 'try_later'],
    ['QUEUE_LIMIT_EXCEEDED', 'try_later'],
    ['SERVICE_UNAVAILABLE', 'try_later'],
    ['EXTERNAL_SERVICE_ERROR', 'try_later'],
    ['INTERNAL_SERVER_ERROR', 'try_later'],
    ['INTERNAL_ERROR', 'try_later'],
    ['VALIDATION_ERROR', 'VALIDATION_ERROR'],
    ['MODEL_UNAVAILABLE', 'MODEL_UNAVAILABLE'],
  ])('a refused task with %s has the label %s', async (code, error) => {
    // The live API gives a bad item an index and an error code, and no key.
    const body = { success: true, results: [{ success: false, index: 0, error: { code } }] };
    const { vendor } = vendorWith(() => reply(200, body));
    expect(await vendor.submit([task('gemini')])).toEqual([{ key: 'k-gemini', ok: false, error }]);
  });

  it('a 409 on submit returns the existing task id', async () => {
    const tasks = [task('chatgpt'), task('gemini')];
    const body = {
      success: true,
      summary: { total: 2, succeeded: 1, failed: 1 },
      results: [
        {
          success: false,
          index: 0,
          error: {
            code: 'RESOURCE_ALREADY_EXISTS',
            message: 'Task already exists',
            details: { field: 'idempotencyKey', value: 'k-chatgpt', taskId: 'existing-1' },
            timestamp: 'x',
          },
        },
        {
          success: false,
          index: 1,
          error: { code: 'RESOURCE_ALREADY_EXISTS', message: 'dup in batch', timestamp: 'x' },
        },
      ],
    };
    const { vendor } = vendorWith(() => reply(200, body));
    const out = await vendor.submit(tasks);
    expect(out[0]).toEqual({
      key: 'k-chatgpt',
      ok: true,
      taskId: 'existing-1',
      creditsToCharge: 5,
    });
    expect(out[1]).toEqual({ key: 'k-gemini', ok: false, error: 'RESOURCE_ALREADY_EXISTS' });
  });

  it('makes no request for an empty list and throws for more than 500 tasks', async () => {
    const { vendor, calls } = vendorWith(() => reply(200, {}));
    expect(await vendor.submit([])).toEqual([]);
    expect(calls).toHaveLength(0);
    const many = Array.from({ length: 501 }, (_, i) => task('chatgpt', { key: `k${i}` }));
    await expect(vendor.submit(many)).rejects.toThrow(RangeError);
    expect(calls).toHaveLength(0);
  });

  it('clamps the priority to the 1 to 10 range of the vendor', async () => {
    const tasks = [task('chatgpt', { priority: 0 }), task('gemini', { priority: 99 })];
    const { vendor, calls } = vendorWith(() => reply(200, batchOk(tasks)));
    await vendor.submit(tasks);
    const sent = calls[0].body as { priority: number }[];
    expect(sent.map((s) => s.priority)).toEqual([1, 10]);
  });

  it('sends a timeout signal on every request', async () => {
    const { vendor, calls } = vendorWith((c) =>
      c.url.includes('countries') ? reply(200, ['US']) : reply(200, fixture('chatgpt')),
    );
    await vendor.poll('abc');
    await vendor.countries('chatgpt');
    expect(calls.every((c) => c.signal instanceof AbortSignal)).toBe(true);
  });
});

describe('cloro vendor: errors', () => {
  it('429 and 503 throw VendorError with kind and retryAfterSec', async () => {
    const tasks = [task('chatgpt')];
    const r429 = vendorWith(() =>
      reply(
        429,
        { success: false, error: { code: 'RATE_LIMIT_EXCEEDED' } },
        { 'Retry-After': '7' },
      ),
    );
    const e429 = await r429.vendor.submit(tasks).catch((e: unknown) => e);
    expect(e429).toBeInstanceOf(VendorError);
    expect(e429).toMatchObject({ kind: 'rate_limited', retryAfterSec: 7 });

    const r503 = vendorWith(() => reply(503, '<html>down</html>', { 'Retry-After': '30' }));
    const e503 = await r503.vendor.submit(tasks).catch((e: unknown) => e);
    expect(e503).toMatchObject({ kind: 'unavailable', retryAfterSec: 30 });
    expect((e503 as Error).message).not.toContain('down');
  });

  it('reads Retry-After as seconds or as an HTTP date, and a bad value as null', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    const run = async (value: string | null) => {
      const { vendor } = vendorWith(() =>
        reply(503, 'x', value === null ? {} : { 'Retry-After': value }),
      );
      const err = (await vendor.poll('a').catch((e: unknown) => e)) as VendorError;
      return err.retryAfterSec;
    };
    expect(await run('12')).toBe(12);
    expect(await run('Tue, 15 Dec 2026 12:01:30 GMT')).toBe(90);
    expect(await run('Tue, 15 Dec 2026 11:00:00 GMT')).toBe(0);
    expect(await run('soon')).toBeNull();
    expect(await run('-5')).toBeNull();
    expect(await run(null)).toBeNull();
  });

  it('maps 403 credit errors, 401 and other statuses', async () => {
    const statusOf = async (status: number, body: unknown) => {
      const { vendor } = vendorWith(() => reply(status, body));
      return (await vendor.poll('a').catch((e: unknown) => e)) as VendorError;
    };
    expect(await statusOf(403, { error: { code: 'INSUFFICIENT_CREDITS' } })).toMatchObject({
      kind: 'out_of_credits',
    });
    expect(await statusOf(403, { error: { code: 'BILLING_SUSPENDED' } })).toMatchObject({
      kind: 'out_of_credits',
    });
    expect(await statusOf(401, { error: { code: 'INVALID_OR_EXPIRED_API_KEY' } })).toMatchObject({
      kind: 'auth',
    });
    expect(await statusOf(500, 'boom')).toMatchObject({ kind: 'unavailable' });
    expect(await statusOf(502, 'boom')).toMatchObject({ kind: 'unavailable' });
    const other = await statusOf(418, { error: { message: 'secret detail from the vendor' } });
    expect(other).toMatchObject({ kind: 'other', retryAfterSec: null });
    expect(other.message).toContain('418');
    expect(other.message).not.toContain('secret detail');
    expect((await statusOf(403, { error: { code: 'SOMETHING_ELSE' } })).kind).toBe('other');
  });

  it('a network error or a timeout is unavailable', async () => {
    for (const err of [
      new TypeError('fetch failed'),
      new DOMException('timed out', 'TimeoutError'),
    ]) {
      const { vendor } = vendorWith(() => Promise.reject(err));
      await expect(vendor.poll('a')).rejects.toMatchObject({ kind: 'unavailable' });
    }
  });

  it('never puts the API key in an error message', async () => {
    const { vendor } = vendorWith(() =>
      Promise.reject(new Error(`connect failed, header Authorization: Bearer ${KEY}`)),
    );
    const err = await vendor.submit([task('chatgpt')]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VendorError);
    expect(String(err)).not.toContain('test-key');
    expect((err as Error).stack ?? '').not.toContain('test-key');
  });

  it('an unparseable submit body is a VendorError, not a crash', async () => {
    const { vendor } = vendorWith(() => reply(200, '<html>not json</html>'));
    await expect(vendor.submit([task('chatgpt')])).rejects.toMatchObject({ kind: 'other' });
    const { vendor: v2 } = vendorWith(() => reply(200, { results: 'nope' }));
    await expect(v2.submit([task('chatgpt')])).rejects.toMatchObject({ kind: 'other' });
  });
});

describe('cloro vendor: poll', () => {
  it.each([
    [4.2, 5],
    [5, 5],
    [0, 0],
    [-3, 0],
    [-0.5, 0],
  ])('reads %d charged credits as the whole number %d', async (creditsCharged, expected) => {
    const body = { ...(fixture('chatgpt') as object), credits: { creditsCharged } };
    const { vendor } = vendorWith(() => reply(200, body));
    const result = await vendor.poll('a');
    expect(result).toMatchObject({ state: 'completed', answer: { creditsCharged: expected } });
  });

  it('parses each recorded answer into text, sources and entities', async () => {
    const expected: Record<
      string,
      {
        engine: string;
        textLen: number;
        sources: number;
        credits: number;
        aio: boolean | null;
        first: { position: number; url: string; label: string };
      }
    > = {
      chatgpt: {
        engine: 'chatgpt',
        textLen: 2742,
        sources: 8,
        credits: 5,
        aio: null,
        first: {
          position: 1,
          url: 'https://plainlyexplains.com/explain/what-is-llms-txt',
          label: 'What is llms.txt? Format, examples and who uses it',
        },
      },
      aioverview: {
        engine: 'aioverview',
        textLen: 4421,
        sources: 9,
        credits: 5,
        aio: true,
        first: {
          position: 1,
          url: 'https://llmstxt.org/',
          label: 'The /llms.txt file, v2.1 - llms-txt',
        },
      },
      aimode: {
        engine: 'aimode',
        textLen: 5245,
        sources: 10,
        credits: 4,
        aio: null,
        first: {
          position: 1,
          url: 'https://www.gitbook.com/blog/what-is-llms-txt',
          label: "What is llms.txt? Why it's important and how to create ...",
        },
      },
      gemini: {
        engine: 'gemini',
        textLen: 4573,
        sources: 6,
        credits: 4,
        aio: null,
        first: {
          position: 1,
          url: 'https://www.ayautomate.com/blog/llms-txt#:~:text=llms.%20txt%20is%20a%20proposed%20text%20file%2C,first%20published%20the%20proposal%20in%20September%202024.',
          label: 'What Is llms.txt? Format, Real Adoption Data, and How to Write One',
        },
      },
    };
    for (const [name, want] of Object.entries(expected)) {
      const { vendor, calls } = vendorWith(() => pollBody(name));
      const result = await vendor.poll('task-1');
      expect(calls[0].url).toBe('https://api.cloro.dev/v1/async/task/task-1');
      expect(result.state).toBe('completed');
      if (result.state !== 'completed') continue;
      const a = result.answer;
      expect(a.text.length).toBe(want.textLen);
      expect(a.sources).toHaveLength(want.sources);
      expect(a.sources[0]).toEqual(want.first);
      expect(a.creditsCharged).toBe(want.credits);
      expect(a.aioPresent).toBe(want.aio);
      expect(a.entities).toEqual([]); // the recorded ChatGPT answer has no entities
      expect(isEmptyAnswer(a)).toBe(false);
    }
  });

  it('prefers markdown to text, and uses text when there is no markdown', async () => {
    const aimode = fixture('aimode') as { response: { text: string; markdown: string } };
    const { vendor } = vendorWith(() => pollBody('aimode'));
    const r = await vendor.poll('a');
    expect(r.state === 'completed' && r.answer.text).toBe(aimode.response.markdown);
    expect(aimode.response.markdown).not.toBe(aimode.response.text);

    const chatgpt = fixture('chatgpt') as { response: { text: string } };
    const { vendor: v2 } = vendorWith(() => pollBody('chatgpt'));
    const r2 = await v2.poll('a');
    expect(r2.state === 'completed' && r2.answer.text).toBe(chatgpt.response.text);
  });

  it('maps ChatGPT entities to their names', async () => {
    const body = structuredClone(fixture('chatgpt')) as { response: Record<string, unknown> };
    body.response.entities = [
      { type: 'brand', name: 'Acme' },
      { type: 'product', name: 'Widget', product: { title: 'Widget', price: '1' } },
    ];
    const { vendor } = vendorWith(() => reply(200, body));
    const r = await vendor.poll('a');
    expect(r.state === 'completed' && r.answer.entities).toEqual(['Acme', 'Widget']);
  });

  it('gemini sources hold no searchedPages URL', async () => {
    const raw = fixture('gemini') as { response: { searchedPages: { url: string }[] } };
    expect(raw.response.searchedPages.length).toBeGreaterThan(0);
    const { vendor } = vendorWith(() => pollBody('gemini'));
    const r = await vendor.poll('a');
    if (r.state !== 'completed') throw new Error('expected completed');
    const searched = new Set(raw.response.searchedPages.map((p) => p.url));
    expect(r.answer.sources.some((s) => searched.has(s.url))).toBe(false);
    // searchedPages is never read: remove it and nothing changes
    const stripped = structuredClone(raw) as { response: Record<string, unknown> };
    delete stripped.response.searchedPages;
    const { vendor: v2 } = vendorWith(() => reply(200, stripped));
    expect(await v2.poll('a')).toEqual(r);
  });

  it('an AI Overview result without an overview is aioPresent false', async () => {
    const body = structuredClone(fixture('aioverview')) as { response: Record<string, unknown> };
    delete body.response.aioverview;
    const { vendor } = vendorWith(() => reply(200, body));
    const r = await vendor.poll('a');
    expect(r).toEqual({
      state: 'completed',
      answer: { text: '', sources: [], entities: [], aioPresent: false, creditsCharged: 5 },
    });
    if (r.state === 'completed') expect(isEmptyAnswer(r.answer)).toBe(false);
    body.response.aioverview = null;
    const { vendor: v2 } = vendorWith(() => reply(200, body));
    const r2 = await v2.poll('a');
    expect(r2.state === 'completed' && r2.answer.aioPresent).toBe(false);
  });

  it('a source with a relative URL is kept as given', async () => {
    const body = structuredClone(fixture('aimode')) as {
      response: { sources: Record<string, unknown>[] };
    };
    body.response.sources = [
      { position: 1, label: 'Local', url: '/docs/page' },
      { url: 'https://a.example/x' },
    ];
    const { vendor } = vendorWith(() => reply(200, body));
    const r = await vendor.poll('a');
    if (r.state !== 'completed') throw new Error('expected completed');
    expect(r.answer.sources).toEqual([
      { position: 1, url: '/docs/page', label: 'Local' },
      { position: 2, url: 'https://a.example/x', label: null },
    ]);
  });

  describe('a malformed item does not lose a paid answer', () => {
    async function pollWith(engine: 'chatgpt' | 'aimode', patch: Record<string, unknown>) {
      const body = structuredClone(fixture(engine)) as { response: Record<string, unknown> };
      Object.assign(body.response, patch);
      const { vendor } = vendorWith(() => reply(200, body));
      const r = await vendor.poll('a');
      if (r.state !== 'completed') throw new Error(`expected completed, got ${JSON.stringify(r)}`);
      return r.answer;
    }

    it('drops an entity without a name and keeps the answer', async () => {
      const answer = await pollWith('chatgpt', {
        entities: [{ type: 'brand', name: 'Acme' }, { type: 'brand' }, null, 'Acme2', { name: 7 }],
      });
      expect(answer.entities).toEqual(['Acme']);
      expect(answer.text.length).toBe(2742);
      expect(answer.sources).toHaveLength(8);
    });

    it('drops a source without a string url and keeps the rest', async () => {
      const answer = await pollWith('aimode', {
        sources: [
          { position: 1, url: 'https://a.example/1', label: 'A' },
          { position: 2, label: 'no url' },
          { position: 3, url: 42 },
          null,
          'text',
          { position: 5, url: '/relative', label: 7 },
        ],
      });
      expect(answer.sources).toEqual([
        { position: 1, url: 'https://a.example/1', label: 'A' },
        { position: 5, url: '/relative', label: null },
      ]);
      expect(answer.creditsCharged).toBe(4);
    });

    it('counts a missing or null list as empty', async () => {
      const a = await pollWith('chatgpt', { sources: null, entities: null });
      expect(a.sources).toEqual([]);
      expect(a.entities).toEqual([]);
      expect(a.text.length).toBe(2742);
      const body = structuredClone(fixture('aimode')) as { response: Record<string, unknown> };
      delete body.response.sources;
      const { vendor } = vendorWith(() => reply(200, body));
      const r = await vendor.poll('a');
      expect(r.state === 'completed' && r.answer.sources).toEqual([]);
    });

    it('keeps an integer position, and uses index + 1 for a missing or non-integer one', async () => {
      const answer = await pollWith('aimode', {
        sources: [
          { url: 'https://a.example/1' },
          { position: 7, url: 'https://a.example/2' },
          { position: 'x', url: 'https://a.example/3' },
          { position: 1.5, url: 'https://a.example/4' },
        ],
      });
      expect(answer.sources.map((s) => s.position)).toEqual([1, 7, 3, 4]);
    });

    it('renumbers 1..n in the given order when the vendor repeats a position', async () => {
      const answer = await pollWith('aimode', {
        sources: [
          { position: 2, url: 'https://a.example/x' },
          { position: 2, url: 'https://a.example/y' },
          { position: 1, url: 'https://a.example/z' },
        ],
      });
      expect(answer.sources.map((s) => [s.position, s.url])).toEqual([
        [1, 'https://a.example/x'],
        [2, 'https://a.example/y'],
        [3, 'https://a.example/z'],
      ]);
    });

    it('gives unique positions when a fallback index collides with a vendor position', async () => {
      const answer = await pollWith('aimode', {
        sources: [{ position: 2, url: 'https://a.example/x' }, { url: 'https://a.example/y' }],
      });
      expect(answer.sources.map((s) => s.position)).toEqual([1, 2]);
    });
  });

  it('pending states give pending, a failed task gives its error code', async () => {
    for (const status of ['QUEUED', 'PROCESSING']) {
      const { vendor } = vendorWith(() =>
        reply(200, {
          task: { id: 'a', taskType: 'CHATGPT', status },
          credits: { creditsToCharge: 5, creditsCharged: null },
        }),
      );
      expect(await vendor.poll('a')).toEqual({ state: 'pending' });
    }
    const { vendor } = vendorWith(() => pollBody('failed'));
    expect(await vendor.poll('a')).toEqual({
      state: 'failed',
      error: 'EXTERNAL_SERVICE_ERROR',
      creditsCharged: 0,
    });
  });

  it('an unparseable poll body is a failed result, not a throw', async () => {
    const bodies: unknown[] = [
      '<html>gateway</html>',
      { nothing: true },
      { task: { id: 'a', taskType: 'CHATGPT', status: 'WEIRD' } },
    ];
    for (const body of bodies) {
      const { vendor } = vendorWith(() => reply(200, body));
      expect(await vendor.poll('a')).toEqual({
        state: 'failed',
        error: 'unparseable_response',
        creditsCharged: 0,
      });
    }
  });

  it('a completed task with an unreadable answer carries its whole credits', async () => {
    const task = (taskType: string) => ({ id: 'a', taskType, status: 'COMPLETED' });
    const bodies: unknown[] = [
      { task: task('CHATGPT'), credits: { creditsCharged: 4.2 }, response: { text: 5 } },
      { task: task('GOOGLE'), credits: { creditsCharged: 5 }, response: 'moved' },
      { task: task('CHATGPT'), credits: { creditsCharged: 5 } },
      { task: task('BING'), credits: { creditsToCharge: 5 }, response: { text: 'x' } },
    ];
    for (const body of bodies) {
      const { vendor } = vendorWith(() => reply(200, body));
      expect(await vendor.poll('a')).toEqual({
        state: 'failed',
        error: 'unparseable_response',
        creditsCharged: 5,
      });
    }
  });

  it.each([
    ['no credits block', undefined],
    ['a null block', null],
    ['renamed fields', { charged: 5 }],
    ['null fields', { creditsCharged: null, creditsToCharge: null }],
    ['a text', { creditsCharged: '5' }],
    ['a block that is not an object', 5],
  ])(
    'a completed task without a credit number costs the price of its engine: %s',
    async (_, credits) => {
      const pollWith = async (taskType: string, response: unknown) => {
        const body = { task: { taskType, status: 'COMPLETED' }, credits, response };
        return vendorWith(() => reply(200, body)).vendor.poll('a');
      };
      for (const [type, price] of [
        ['CHATGPT', 5],
        ['GEMINI', 4],
      ] as const) {
        expect(await pollWith(type, { text: 'x' })).toMatchObject({
          state: 'completed',
          answer: { creditsCharged: price },
        });
        expect(await pollWith(type, { text: 5 })).toMatchObject({
          state: 'failed',
          creditsCharged: price,
        });
      }
      // An unknown engine counts as the most expensive one.
      expect(await pollWith('BING', { text: 'x' })).toMatchObject({ creditsCharged: 5 });
    },
  );

  it('uses creditsToCharge when creditsCharged is not a number, and a real 0 stays 0', async () => {
    const pollWith = (credits: unknown) => {
      const body = { task: { taskType: 'CHATGPT', status: 'COMPLETED' }, credits, response: 'bad' };
      return vendorWith(() => reply(200, body)).vendor.poll('a');
    };
    expect(await pollWith({ creditsCharged: null, creditsToCharge: 3 })).toMatchObject({
      creditsCharged: 3,
    });
    expect(await pollWith({ creditsCharged: 0, creditsToCharge: 5 })).toMatchObject({
      creditsCharged: 0,
    });
  });

  it('a failed task and an unreadable envelope carry no credits', async () => {
    const credits = { creditsCharged: 5 };
    const bodies: [unknown, string][] = [
      [{ task: { taskType: 'CHATGPT', status: 'FAILED' }, credits }, 'task_failed'],
      [{ task: { taskType: 'CHATGPT', status: 'WEIRD' }, credits }, 'unparseable_response'],
    ];
    for (const [body, error] of bodies) {
      const { vendor } = vendorWith(() => reply(200, body));
      expect(await vendor.poll('a')).toEqual({ state: 'failed', error, creditsCharged: 0 });
    }
  });

  it('a 404 on poll is a failed result because the vendor deleted the task', async () => {
    const { vendor } = vendorWith(() => reply(404, { error: { code: 'NOT_FOUND' } }));
    expect(await vendor.poll('a')).toEqual({
      state: 'failed',
      error: 'task_not_found',
      creditsCharged: 0,
    });
  });

  it('encodes the task id in the path', async () => {
    const { vendor, calls } = vendorWith(() => pollBody('chatgpt'));
    await vendor.poll('a/b?c');
    expect(calls[0].url).toBe('https://api.cloro.dev/v1/async/task/a%2Fb%3Fc');
  });
});

describe('cloro vendor: countries', () => {
  it('asks for the engine model, upper-cases and caches for 24 hours', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
    const { vendor, calls } = vendorWith(() => reply(200, ['us', 'GB', 'gb', 'DE', 'USA', '1A']));
    expect(await vendor.countries('aioverview')).toEqual(['US', 'GB', 'DE']);
    expect(calls[0].url).toBe('https://api.cloro.dev/v1/countries?model=aioverview');
    await vendor.countries('aioverview');
    expect(calls).toHaveLength(1);
    await vendor.countries('gemini');
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe('https://api.cloro.dev/v1/countries?model=gemini');
    vi.setSystemTime(new Date('2026-12-16T12:00:01Z'));
    await vendor.countries('aioverview');
    expect(calls).toHaveLength(3);
  });

  it('does not cache a failed call', async () => {
    let n = 0;
    const { vendor, calls } = vendorWith(() => (++n === 1 ? reply(503, 'x') : reply(200, ['US'])));
    await expect(vendor.countries('chatgpt')).rejects.toMatchObject({ kind: 'unavailable' });
    expect(await vendor.countries('chatgpt')).toEqual(['US']);
    expect(calls).toHaveLength(2);
    const { vendor: v2 } = vendorWith(() => reply(200, { not: 'an array' }));
    await expect(v2.countries('chatgpt')).rejects.toMatchObject({ kind: 'other' });
  });
});

describe('isEmptyAnswer', () => {
  const base: VendorAnswer = {
    text: 'x'.repeat(10),
    sources: [],
    entities: [],
    aioPresent: null,
    creditsCharged: 4,
  };
  it('is true for no sources and a short text', () => {
    expect(isEmptyAnswer(base)).toBe(true);
    expect(isEmptyAnswer({ ...base, text: `  ${'x'.repeat(159)}  ` })).toBe(true);
  });
  it('is false with a source or with a long text', () => {
    expect(
      isEmptyAnswer({ ...base, sources: [{ position: 1, url: 'https://a.example', label: null }] }),
    ).toBe(false);
    expect(isEmptyAnswer({ ...base, text: 'x'.repeat(160) })).toBe(false);
  });
  it('is false when Google shows no AI Overview (ruling R1)', () => {
    expect(isEmptyAnswer({ ...base, text: '', aioPresent: false })).toBe(false);
    expect(isEmptyAnswer({ ...base, text: '', aioPresent: true })).toBe(true);
  });
});
