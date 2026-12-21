/**
 * Bright Data adapter: Reddit and X datasets (async trigger, progress, snapshot download) and the
 * SERP API. The sync scrape is not used: the probe of 2026-12-21 found it unusable.
 * Docs read on 2026-12-20: https://docs.brightdata.com/api-reference
 * Errors are VendorError. A message holds the call name and the status only, never the key or a body.
 */
import { REDDIT_POSTS_PER_TOPIC } from '../../../shared/listen';
import { VendorError } from '../aiTracking/vendors/types';

/** The end of the message of a 2xx answer that cannot be read. */
const UNPARSEABLE = 'unparseable_response';

/**
 * True for the error of a 2xx answer whose body cannot be read. Bright Data bills such a call, so
 * the caller counts an estimate in the ledger.
 */
export function isUnparseable(err: unknown): boolean {
  return err instanceof VendorError && err.kind === 'other' && err.message.endsWith(UNPARSEABLE);
}

const DEFAULT_BASE_URL = 'https://api.brightdata.com';
const REQUEST_TIMEOUT_MS = 30_000;
/** A snapshot download can be slow. */
const LONG_TIMEOUT_MS = 120_000;

/**
 * The dataset calls of Listen. `reddit_posts_keyword` discovers the Reddit posts of each keyword
 * (input `{ keyword, date, num_of_posts }`; the probe of 2026-12-21 found `date` required). The
 * others collect by URL. When the keyword call finds nothing, the SERP API finds the threads.
 */
export type DatasetCall =
  'reddit_posts_keyword' | 'reddit_posts_url' | 'reddit_comments_url' | 'x_posts_url';

/**
 * The input of the Reddit discover by keyword for one keyword: 9 posts of the past week. The probe
 * of 2026-12-21 found `date` required (without it the trigger answers 400).
 */
export function keywordInput(keyword: string): {
  keyword: string;
  date: string;
  num_of_posts: number;
} {
  return { keyword, date: 'Past week', num_of_posts: REDDIT_POSTS_PER_TOPIC };
}

const REDDIT_POSTS = 'gd_lvz8ah06191smkebj4';
const REDDIT_COMMENTS = 'gd_lvzdpsdlw09j6t702';
const X_POSTS = 'gd_lwxkxvnf1cynvib9co';

const DATASETS: Record<DatasetCall, { id: string; params: Record<string, string> }> = {
  reddit_posts_keyword: {
    id: REDDIT_POSTS,
    params: { type: 'discover_new', discover_by: 'keyword' },
  },
  reddit_posts_url: { id: REDDIT_POSTS, params: {} },
  reddit_comments_url: { id: REDDIT_COMMENTS, params: {} },
  x_posts_url: { id: X_POSTS, params: {} },
};

export interface BrightData {
  /** Starts a collection. Returns the snapshot id. */
  trigger(dataset: DatasetCall, inputs: Record<string, unknown>[]): Promise<string>;
  /** Any status other than ready or failed (starting, building, running) is running. */
  progress(snapshotId: string): Promise<'running' | 'ready' | 'failed'>;
  /** The records of a snapshot. A 202 (not ready) throws 'unavailable'. */
  download(snapshotId: string): Promise<unknown>;
  /** Google results of the last week, parsed. Needs BRIGHTDATA_SERP_ZONE. */
  serp(query: string): Promise<unknown>;
}

interface Raw {
  status: number;
  headers: Headers;
  text: string;
}

/** Seconds from a Retry-After header: whole seconds or an HTTP date. A missing or bad value is null. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const at = /[A-Za-z]{3}/.test(trimmed) ? Date.parse(trimmed) : Number.NaN;
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** Parses a JSON body, or lines of JSON. Undefined when it is neither. */
function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // Bright Data can return one JSON record per line.
    const lines = text.split('\n').filter((l) => l.trim() !== '');
    if (lines.length === 0) return undefined;
    try {
      return lines.map((l) => JSON.parse(l) as unknown);
    } catch {
      return undefined;
    }
  }
}

export function createBrightData(
  env: Record<string, string | undefined> = process.env,
  fetchImpl?: typeof fetch,
): BrightData | null {
  const apiKey = env.BRIGHTDATA_API_KEY?.trim();
  if (!apiKey) return null;
  const serpZone = env.BRIGHTDATA_SERP_ZONE?.trim() || null;

  /** One request with a timeout. A network error or a timeout is 'unavailable'. */
  async function send(
    call: string,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Raw> {
    try {
      const doFetch = fetchImpl ?? fetch;
      const res = await doFetch(`${DEFAULT_BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { status: res.status, headers: res.headers, text: await res.text() };
    } catch (err) {
      // Never put err.message in the error: it can echo request headers.
      const name = err instanceof Error ? err.name : 'Error';
      throw new VendorError('unavailable', `brightdata ${call} request failed: ${name}`);
    }
  }

  /** Throws the VendorError for a non-2xx status. The message has the call name and the status only. */
  function failFor(call: string, raw: Raw): never {
    const { status } = raw;
    if (status === 401 || status === 403) {
      throw new VendorError('auth', `brightdata ${call} rejected the API key (${status})`);
    }
    if (status === 402) {
      throw new VendorError('out_of_credits', `brightdata ${call} account has no credits (402)`);
    }
    if (status === 429) {
      throw new VendorError(
        'rate_limited',
        `brightdata ${call} rate limit (429)`,
        parseRetryAfter(raw.headers.get('Retry-After')),
      );
    }
    if (status >= 500) {
      throw new VendorError(
        'unavailable',
        `brightdata ${call} unavailable (${status})`,
        parseRetryAfter(raw.headers.get('Retry-After')),
      );
    }
    throw new VendorError('other', `brightdata ${call} returned HTTP ${status}`);
  }

  /** The JSON body of a 2xx answer. A 202 means the data is not ready: 'unavailable'. */
  function okJson(call: string, raw: Raw, allow202 = true): unknown {
    if (raw.status < 200 || raw.status >= 300) failFor(call, raw);
    if (raw.status === 202 && !allow202) {
      throw new VendorError('unavailable', `brightdata ${call} not ready (202)`);
    }
    const json = readJson(raw.text);
    if (json === undefined) throw new VendorError('other', `brightdata ${call} ${UNPARSEABLE}`);
    return json;
  }

  function datasetPath(route: string, dataset: DatasetCall): string {
    const spec = DATASETS[dataset];
    const q = new URLSearchParams({ dataset_id: spec.id, include_errors: 'true', ...spec.params });
    return `/datasets/v3/${route}?${q.toString()}`;
  }

  async function trigger(dataset: DatasetCall, inputs: Record<string, unknown>[]): Promise<string> {
    const raw = await send('trigger', 'POST', datasetPath('trigger', dataset), inputs);
    const id = (okJson('trigger', raw) as { snapshot_id?: unknown } | null)?.snapshot_id;
    if (typeof id !== 'string' || id === '') {
      throw new VendorError('other', 'brightdata trigger unparseable_response');
    }
    return id;
  }

  async function progress(snapshotId: string): Promise<'running' | 'ready' | 'failed'> {
    const raw = await send(
      'progress',
      'GET',
      `/datasets/v3/progress/${encodeURIComponent(snapshotId)}`,
    );
    const status = (okJson('progress', raw) as { status?: unknown } | null)?.status;
    if (typeof status !== 'string') {
      throw new VendorError('other', 'brightdata progress unparseable_response');
    }
    if (status === 'ready') return 'ready';
    if (status === 'failed') return 'failed';
    return 'running';
  }

  async function download(snapshotId: string): Promise<unknown> {
    const raw = await send(
      'download',
      'GET',
      `/datasets/v3/snapshot/${encodeURIComponent(snapshotId)}?format=json`,
      undefined,
      LONG_TIMEOUT_MS,
    );
    return okJson('download', raw, false);
  }

  async function serp(query: string): Promise<unknown> {
    if (!serpZone) throw new VendorError('other', 'brightdata serp has no zone');
    const url = `https://www.google.com/search?${new URLSearchParams({ q: query, tbs: 'qdr:w' }).toString()}`;
    const raw = await send('serp', 'POST', '/request', {
      zone: serpZone,
      url,
      format: 'raw',
      data_format: 'parsed_light',
    });
    return serpAnswer(raw);
  }

  /**
   * The parsed answer of a SERP call. Bright Data answers 200 for a query that failed recently:
   * a text body, or a JSON body with a status_code of 429 or 5xx, or an x-brd-error header. None
   * of these is a billed result, so each is 'rate_limited' and the keyword is tried on a later
   * tick. The message has labels only, never the body or the header value.
   */
  function serpAnswer(raw: Raw): unknown {
    if (raw.status < 200 || raw.status >= 300) failFor('serp', raw);
    const json = readJson(raw.text);
    const inner =
      json && typeof json === 'object' && !Array.isArray(json)
        ? (json as { status_code?: unknown; headers?: unknown })
        : null;
    const innerHeaders =
      inner?.headers && typeof inner.headers === 'object'
        ? (inner.headers as Record<string, unknown>)
        : {};
    const innerRetry = innerHeaders['retry-after'] ?? innerHeaders['Retry-After'];
    const retryAfter =
      parseRetryAfter(raw.headers.get('Retry-After')) ??
      (typeof innerRetry === 'string' || typeof innerRetry === 'number'
        ? parseRetryAfter(String(innerRetry))
        : null);
    const code = typeof inner?.status_code === 'number' ? inner.status_code : null;
    const failedText = json === undefined && /recently failed|try again later/i.test(raw.text);
    if (
      failedText ||
      raw.headers.has('x-brd-error') ||
      code === 429 ||
      (code !== null && code >= 500)
    ) {
      throw new VendorError(
        'rate_limited',
        'brightdata serp query failed, try later (200)',
        retryAfter,
      );
    }
    if (json === undefined) throw new VendorError('other', `brightdata serp ${UNPARSEABLE}`);
    return json;
  }

  return { trigger, progress, download, serp };
}
