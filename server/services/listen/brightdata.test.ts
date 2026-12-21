import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VendorError } from '../aiTracking/vendors/types';
import { createBrightData, isUnparseable, keywordInput, type BrightData } from './brightdata';

const KEY = 'bd-test-key-9876';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
}

interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal: AbortSignal | null | undefined;
}

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, { status, headers });
}

function setup(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: new URL(String(input)),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init?.signal,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  const bd = createBrightData(
    { BRIGHTDATA_API_KEY: KEY, BRIGHTDATA_SERP_ZONE: 'zone1' },
    fetchImpl,
  );
  if (!bd) throw new Error('adapter missing');
  return { bd, calls };
}

async function failure(run: (bd: BrightData) => Promise<unknown>, status: number, headers = {}) {
  const { bd } = setup(() => reply(status, { error: `secret body ${KEY}` }, headers));
  try {
    await run(bd);
  } catch (err) {
    return err as VendorError;
  }
  throw new Error('did not throw');
}

describe('createBrightData', () => {
  it('returns null without a key', () => {
    expect(createBrightData({})).toBeNull();
    expect(createBrightData({ BRIGHTDATA_API_KEY: '  ' })).toBeNull();
  });
});

describe('trigger', () => {
  it('sends the key and returns the snapshot id', async () => {
    const { bd, calls } = setup(() => reply(200, { snapshot_id: 's_abc' }));
    const id = await bd.trigger('reddit_comments_url', [{ url: 'https://x', days_back: 7 }]);
    expect(id).toBe('s_abc');
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(calls[0].url.pathname).toBe('/datasets/v3/trigger');
    expect(calls[0].url.searchParams.get('dataset_id')).toBe('gd_lvzdpsdlw09j6t702');
    expect(calls[0].url.searchParams.get('include_errors')).toBe('true');
    expect(calls[0].url.searchParams.get('type')).toBeNull();
    expect(calls[0].body).toEqual([{ url: 'https://x', days_back: 7 }]);
    expect(calls[0].signal).toBeInstanceOf(AbortSignal);
  });

  it('maps each call to its dataset; only the Reddit keyword call has discover parameters', async () => {
    const { bd, calls } = setup(() => reply(200, { snapshot_id: 's_1' }));
    await bd.trigger('reddit_posts_keyword', [
      { keyword: 'llms.txt', date: 'Past week', num_of_posts: 9 },
    ]);
    await bd.trigger('reddit_posts_url', [{ url: 'https://r' }]);
    await bd.trigger('x_posts_url', [{ url: 'https://x' }]);
    const [kw, url, x] = calls.map((c) => c.url.searchParams);
    expect(kw.get('dataset_id')).toBe('gd_lvz8ah06191smkebj4');
    expect(kw.get('type')).toBe('discover_new');
    expect(kw.get('discover_by')).toBe('keyword');
    expect(calls[0].body).toEqual([{ keyword: 'llms.txt', date: 'Past week', num_of_posts: 9 }]);
    expect(url.get('dataset_id')).toBe('gd_lvz8ah06191smkebj4');
    expect(url.get('type')).toBeNull();
    expect(url.get('discover_by')).toBeNull();
    expect(x.get('dataset_id')).toBe('gd_lwxkxvnf1cynvib9co');
  });

  it('fails with kind other when the response has no snapshot id', async () => {
    const { bd } = setup(() => reply(200, { nope: 1 }));
    await expect(bd.trigger('x_posts_url', [])).rejects.toMatchObject({ kind: 'other' });
  });
});

describe('error mapping', () => {
  it('maps 401 to auth without the key or the body in the message', async () => {
    const err = await failure((bd) => bd.trigger('x_posts_url', [{ url: 'u' }]), 401);
    expect(err).toBeInstanceOf(VendorError);
    expect(err.kind).toBe('auth');
    expect(err.message).toContain('trigger');
    expect(err.message).toContain('401');
    expect(err.message).not.toContain(KEY);
    expect(err.message).not.toContain('secret body');
  });

  it('maps 403 to auth, 402 to out_of_credits and 400 to other', async () => {
    const run = (bd: BrightData) => bd.progress('s_1');
    expect((await failure(run, 403)).kind).toBe('auth');
    expect((await failure(run, 402)).kind).toBe('out_of_credits');
    expect((await failure(run, 400)).kind).toBe('other');
  });

  it('maps 429 with Retry-After', async () => {
    const err = await failure((bd) => bd.progress('s_1'), 429, { 'Retry-After': '30' });
    expect(err.kind).toBe('rate_limited');
    expect(err.retryAfterSec).toBe(30);
  });

  it('maps 429 without Retry-After to null', async () => {
    const err = await failure((bd) => bd.progress('s_1'), 429);
    expect(err.retryAfterSec).toBeNull();
  });

  it('maps 5xx and a network error to unavailable', async () => {
    expect((await failure((bd) => bd.download('s_1'), 503)).kind).toBe('unavailable');
    const { bd } = setup(() => {
      throw new TypeError(`fetch failed for ${KEY}`);
    });
    const err = await bd.serp('q').catch((e: VendorError) => e);
    expect(err).toBeInstanceOf(VendorError);
    expect((err as VendorError).kind).toBe('unavailable');
    expect((err as VendorError).message).not.toContain(KEY);
  });
});

describe('progress', () => {
  it('maps running, ready and failed', async () => {
    const answers: Record<string, unknown> = {
      running: fixture('progress-running'),
      ready: fixture('progress-ready'),
      failed: { status: 'failed' },
      starting: { status: 'starting' },
      building: { status: 'building' },
    };
    const want: Record<string, string> = {
      running: 'running',
      ready: 'ready',
      failed: 'failed',
      starting: 'running',
      building: 'running',
    };
    for (const name of Object.keys(answers)) {
      const { bd, calls } = setup(() => reply(200, answers[name]));
      expect(await bd.progress('s_x/y')).toBe(want[name]);
      expect(calls[0].method).toBe('GET');
      expect(calls[0].url.pathname).toBe('/datasets/v3/progress/s_x%2Fy');
    }
  });

  it('fails with kind other for a body without a status', async () => {
    const { bd } = setup(() => reply(200, { hello: 1 }));
    await expect(bd.progress('s_1')).rejects.toMatchObject({ kind: 'other' });
  });
});

describe('download', () => {
  it('returns the parsed records', async () => {
    const records = fixture('reddit-posts');
    const { bd, calls } = setup(() => reply(200, records));
    expect(await bd.download('s_1')).toEqual(records);
    expect(calls[0].url.pathname).toBe('/datasets/v3/snapshot/s_1');
    expect(calls[0].url.searchParams.get('format')).toBe('json');
  });

  it('reads lines of JSON', async () => {
    const { bd } = setup(() => reply(200, '{"a":1}\n{"a":2}\n'));
    expect(await bd.download('s_1')).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it('treats a 202 as not ready (unavailable)', async () => {
    const { bd } = setup(() => reply(202, { status: 'building' }));
    await expect(bd.download('s_1')).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('fails with kind other for a body that is not JSON', async () => {
    const { bd } = setup(() => reply(200, '<html>oops</html>'));
    await expect(bd.download('s_1')).rejects.toMatchObject({ kind: 'other' });
  });
});

describe('isUnparseable', () => {
  it('is true for a 2xx answer that cannot be read, and false for any other error', async () => {
    const { bd } = setup(() => reply(200, '<html>oops</html>'));
    const err = await bd.download('s_1').catch((e: unknown) => e);
    expect(isUnparseable(err)).toBe(true);
    expect(isUnparseable(await failure((b) => b.download('s_1'), 400))).toBe(false);
    expect(isUnparseable(await failure((b) => b.download('s_1'), 503))).toBe(false);
    expect(isUnparseable(new Error('unparseable_response'))).toBe(false);
  });
});

describe('serp', () => {
  it('posts the zone and the Google URL with the week filter', async () => {
    const result = fixture('serp');
    const { bd, calls } = setup(() => reply(200, result));
    expect(await bd.serp('site:reddit.com llms.txt')).toEqual(result);
    expect(calls[0].url.pathname).toBe('/request');
    expect(calls[0].method).toBe('POST');
    const body = calls[0].body as Record<string, string>;
    expect(body.zone).toBe('zone1');
    expect(body.format).toBe('raw');
    expect(body.data_format).toBe('parsed_light');
    const target = new URL(body.url);
    expect(target.hostname).toBe('www.google.com');
    expect(target.searchParams.get('q')).toBe('site:reddit.com llms.txt');
    expect(target.searchParams.get('tbs')).toBe('qdr:w');
  });

  const RECENTLY_FAILED =
    'This query recently failed and cannot be attempted at this time. Please try again later, after a minimum of 15 seconds. https://docs.brightdata.com/scraping-automation/serp-api/debugging#serp-api-error-catalog';

  it('treats a 200 text answer "recently failed" as rate_limited, not unparseable', async () => {
    const { bd } = setup(() => reply(200, RECENTLY_FAILED));
    const err = await bd.serp('q').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VendorError);
    expect((err as VendorError).kind).toBe('rate_limited');
    expect(isUnparseable(err)).toBe(false);
    expect((err as VendorError).message).not.toContain('recently failed');
  });

  it('treats a text answer "try again later" as rate_limited', async () => {
    const { bd } = setup(() => reply(200, 'Please try again later.'));
    await expect(bd.serp('q')).rejects.toMatchObject({ kind: 'rate_limited' });
  });

  it('treats a JSON body with status_code 429 as rate_limited and keeps the retry-after hint', async () => {
    const { bd } = setup(() =>
      reply(200, {
        status_code: 429,
        headers: { 'retry-after': '15', 'x-brd-error': 'secret detail' },
        body: RECENTLY_FAILED,
      }),
    );
    const err = (await bd.serp('q').catch((e: unknown) => e)) as VendorError;
    expect(err.kind).toBe('rate_limited');
    expect(err.retryAfterSec).toBe(15);
    expect(isUnparseable(err)).toBe(false);
    expect(err.message).not.toContain('secret detail');
  });

  it('treats a JSON body with a 5xx status_code as rate_limited', async () => {
    const { bd } = setup(() => reply(200, { status_code: 503, headers: {}, body: '' }));
    await expect(bd.serp('q')).rejects.toMatchObject({ kind: 'rate_limited' });
  });

  it('treats an x-brd-error response header as rate_limited, with the Retry-After header', async () => {
    const { bd } = setup(() =>
      reply(200, { organic: [] }, { 'x-brd-error': 'detail', 'Retry-After': '20' }),
    );
    const err = (await bd.serp('q').catch((e: unknown) => e)) as VendorError;
    expect(err.kind).toBe('rate_limited');
    expect(err.retryAfterSec).toBe(20);
  });

  it('keeps a good answer with a 2xx status_code or organic results', async () => {
    const good = { general: {}, input: {}, organic: [], navigation: [], status_code: 200 };
    const { bd } = setup(() => reply(200, good));
    expect(await bd.serp('q')).toEqual(good);
  });

  it('still counts a text body without the failure phrases as unparseable', async () => {
    const { bd } = setup(() => reply(200, '<html>nothing</html>'));
    const err = await bd.serp('q').catch((e: unknown) => e);
    expect(isUnparseable(err)).toBe(true);
  });

  it('fails with kind other when no zone is set', async () => {
    const bd = createBrightData({ BRIGHTDATA_API_KEY: KEY }, (async () =>
      reply(200, {})) as typeof fetch);
    await expect(bd?.serp('q')).rejects.toMatchObject({ kind: 'other' });
  });
});

describe('keywordInput', () => {
  it('asks for 9 posts of the past week; date is required by Bright Data', () => {
    expect(keywordInput('crm tools')).toEqual({
      keyword: 'crm tools',
      date: 'Past week',
      num_of_posts: 9,
    });
  });
});
