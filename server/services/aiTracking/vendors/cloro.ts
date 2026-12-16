/**
 * cloro adapter: asks ChatGPT, Google AI Overview, Google AI Mode and Gemini through the async task API.
 * Docs: https://cloro.com/docs (batch: POST /v1/async/task/batch, status: GET /v1/async/task/{id}).
 * The wire shapes below were recorded on 2026-12-15 (see fixtures/). Every body goes through Zod, which is
 * tolerant of unknown fields and strict on the fields read here.
 */
import { z } from 'zod';
import { AI_ENGINES, ENGINE_CREDITS, type AiEngine } from '../../../../shared/aiTracking';
import {
  VendorError,
  type AnswerVendor,
  type VendorAnswer,
  type VendorPollResult,
  type VendorSubmitResult,
  type VendorTask,
} from './types';

const DEFAULT_BASE_URL = 'https://api.cloro.dev';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_BATCH = 500;
const COUNTRIES_TTL_MS = 24 * 60 * 60 * 1000;
const COUNTRY_CODE = /^[A-Z]{2}$/;

const TASK_TYPE: Record<AiEngine, string> = {
  chatgpt: 'CHATGPT',
  aioverview: 'GOOGLE',
  aimode: 'AIMODE',
  gemini: 'GEMINI',
};
const ENGINE_OF_TASK_TYPE: Record<string, AiEngine> = {
  CHATGPT: 'chatgpt',
  GOOGLE: 'aioverview',
  AIMODE: 'aimode',
  GEMINI: 'gemini',
};

const CREDIT_CODES: ReadonlySet<string> = new Set(['INSUFFICIENT_CREDITS', 'BILLING_SUSPENDED']);
/** The limits and outages of the vendor. The prompt is fine. */
const TRY_LATER_CODES: ReadonlySet<string> = new Set([
  'RATE_LIMIT_EXCEEDED',
  'CONCURRENCY_LIMIT_EXCEEDED',
  'QUEUE_LIMIT_EXCEEDED',
  'SERVICE_UNAVAILABLE',
  'EXTERNAL_SERVICE_ERROR',
]);

/** What the vendor calls an engine in GET /v1/countries?model=. The names match ours. */
const COUNTRIES_MODEL: Record<AiEngine, string> = {
  chatgpt: 'chatgpt',
  aioverview: 'aioverview',
  aimode: 'aimode',
  gemini: 'gemini',
};

// ---------- request payloads ----------

function buildPayload(task: VendorTask): Record<string, unknown> {
  const hl = task.language ? { hl: task.language } : {};
  switch (task.engine) {
    case 'chatgpt':
      return { prompt: task.prompt, country: task.country };
    case 'aioverview':
      return {
        query: task.searchQuery,
        country: task.country,
        ...hl,
        include: { aioverview: { markdown: true } },
      };
    case 'aimode':
      return { prompt: task.prompt, country: task.country, ...hl, include: { markdown: true } };
    case 'gemini':
      return { prompt: task.prompt, country: task.country, include: { markdown: true } };
  }
}

function buildBatchItem(task: VendorTask): Record<string, unknown> {
  return {
    taskType: TASK_TYPE[task.engine],
    payload: buildPayload(task),
    idempotencyKey: task.key,
    priority: Math.min(10, Math.max(1, Math.round(task.priority))),
  };
}

// ---------- response schemas ----------

const batchEnvelope = z.object({ results: z.array(z.unknown()) });
const batchItem = z.object({
  success: z.boolean(),
  index: z.number().int(),
  task: z.object({ id: z.string(), idempotencyKey: z.string().nullish() }).nullish(),
  credits: z.object({ creditsToCharge: z.number().nullish() }).nullish(),
  error: z
    .object({
      code: z.string(),
      details: z.object({ taskId: z.string().nullish() }).nullish(),
    })
    .nullish(),
});

const pollEnvelope = z.object({
  task: z.object({
    taskType: z.string(),
    status: z.enum(['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED']),
  }),
  // Read by chargedCredits: a changed credits block must not hide that the task is paid.
  credits: z.unknown().optional(),
  response: z.unknown().optional(),
});
const finiteOrNull = z.number().finite().nullable().catch(null);
const creditsBlock = z
  .object({ creditsToCharge: finiteOrNull, creditsCharged: finiteOrNull })
  .catch({ creditsToCharge: null, creditsCharged: null });
const failedResponse = z.object({ error: z.object({ code: z.string() }) });

// The answer block is strict, but its lists are read item by item: a bad item is dropped, so one odd
// source or entity does not lose an answer that is already paid for. A missing or null list is empty.
const sourceItem = z.object({
  position: z.unknown().optional(),
  url: z.string(),
  label: z.unknown().optional(),
});
const entityItem = z.object({ name: z.string() });
const answerBlock = z.object({
  text: z.string().nullish(),
  markdown: z.string().nullish(),
  sources: z.array(z.unknown()).nullish(),
});
const chatgptBlock = answerBlock.extend({
  entities: z.array(z.unknown()).nullish(),
});
const aioverviewResponse = z.object({ aioverview: answerBlock.nullish() });

const countryList = z.array(z.string());

// ---------- helpers ----------

/** The spend ledger counts whole credits. A part of a credit counts as 1, a negative number as 0. */
function wholeCredits(credits: number): number {
  return Math.max(0, Math.ceil(credits));
}

/**
 * The credits of a COMPLETED task. Without a number it counts the price of the
 * engine (of the most expensive one when the engine is unknown), never 0: the
 * spend cap must see every paid task. A real 0 stays 0.
 */
function chargedCredits(credits: unknown, engine: AiEngine | undefined): number {
  const { creditsCharged, creditsToCharge } = creditsBlock.parse(credits);
  const price = engine ? ENGINE_CREDITS[engine] : Math.max(...Object.values(ENGINE_CREDITS));
  return wholeCredits(creditsCharged ?? creditsToCharge ?? price);
}

/** Seconds from a Retry-After header: whole seconds or an HTTP date. A missing or bad value is null. */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  // An HTTP date has a day and month name. Date.parse also accepts bare numbers such as "-5".
  const at = /[A-Za-z]{3}/.test(trimmed) ? Date.parse(trimmed) : Number.NaN;
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/**
 * Keeps the vendor's integer position, else index + 1. The database key is run id + position, so positions
 * must be unique within one answer: if the vendor repeats one, the sources are renumbered 1..n in order.
 */
function readSources(items: unknown[] | null | undefined): VendorAnswer['sources'] {
  const kept = (items ?? []).flatMap((item) => {
    const parsed = sourceItem.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
  const sources = kept.map((s, i) => ({
    position: Number.isInteger(s.position) ? (s.position as number) : i + 1,
    url: s.url,
    label: typeof s.label === 'string' ? s.label : null,
  }));
  const unique = new Set(sources.map((s) => s.position)).size === sources.length;
  return unique ? sources : sources.map((s, i) => ({ ...s, position: i + 1 }));
}

function readEntities(items: unknown[] | null | undefined): string[] {
  return (items ?? []).flatMap((item) => {
    const parsed = entityItem.safeParse(item);
    return parsed.success ? [parsed.data.name] : [];
  });
}

/**
 * Null when the vendor gives sources but no text: the engine did answer, and the text cannot be read. As an
 * answer it would count as "not named". Without sources it is an empty answer (isEmptyAnswer), which is valid.
 */
function toAnswer(
  block: z.infer<typeof answerBlock>,
  entities: string[],
  aioPresent: boolean | null,
  creditsCharged: number,
): VendorAnswer | null {
  const text = block.markdown?.trim() ? block.markdown : (block.text ?? '');
  // The list as given: a source that cannot be read also shows that there was an answer.
  if (text.trim() === '' && block.sources?.length) return null;
  return { text, sources: readSources(block.sources), entities, aioPresent, creditsCharged };
}

function parseAnswer(
  engine: AiEngine,
  response: unknown,
  creditsCharged: number,
): VendorAnswer | null {
  if (engine === 'aioverview') {
    const parsed = aioverviewResponse.safeParse(response);
    if (!parsed.success) return null;
    const block = parsed.data.aioverview;
    if (!block) return { text: '', sources: [], entities: [], aioPresent: false, creditsCharged };
    return toAnswer(block, [], true, creditsCharged);
  }
  if (engine === 'chatgpt') {
    const parsed = chatgptBlock.safeParse(response);
    if (!parsed.success) return null;
    return toAnswer(parsed.data, readEntities(parsed.data.entities), null, creditsCharged);
  }
  const parsed = answerBlock.safeParse(response);
  return parsed.success ? toAnswer(parsed.data, [], null, creditsCharged) : null;
}

function failed(error: string, creditsCharged = 0): VendorPollResult {
  return { state: 'failed', error, creditsCharged };
}

function toPollResult(body: unknown): VendorPollResult {
  const parsed = pollEnvelope.safeParse(body);
  if (!parsed.success) return failed('unparseable_response');
  const { task, credits, response } = parsed.data;
  if (task.status === 'QUEUED' || task.status === 'PROCESSING') return { state: 'pending' };
  if (task.status === 'FAILED') {
    const reason = failedResponse.safeParse(response);
    return failed(reason.success ? reason.data.error.code : 'task_failed');
  }
  const engine: AiEngine | undefined = ENGINE_OF_TASK_TYPE[task.taskType];
  const charged = chargedCredits(credits, engine);
  const answer = engine && response !== undefined ? parseAnswer(engine, response, charged) : null;
  // The task is complete, so it is paid, also when the answer cannot be read.
  return answer ? { state: 'completed', answer } : failed('unparseable_response', charged);
}

// ---------- the vendor ----------

interface Raw {
  status: number;
  headers: Headers;
  text: string;
}

export function createCloroVendor(opts: {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}): AnswerVendor {
  const baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const countryCache = new Map<AiEngine, { at: number; list: string[] }>();

  /** One request with a timeout. A network error or a timeout is 'unavailable'. */
  async function send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Raw> {
    try {
      const doFetch = opts.fetchImpl ?? fetch;
      const res = await doFetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { status: res.status, headers: res.headers, text: await res.text() };
    } catch (err) {
      // Never put err.message in the error: it can echo request headers.
      const name = err instanceof Error ? err.name : 'Error';
      throw new VendorError('unavailable', `cloro request failed: ${name}`);
    }
  }

  function readJson(raw: Raw): unknown {
    try {
      return JSON.parse(raw.text);
    } catch {
      return undefined;
    }
  }

  /** Throws the VendorError for a non-2xx status. The message has the status code only. */
  function failFor(raw: Raw): never {
    const retryAfter = parseRetryAfter(raw.headers.get('Retry-After'));
    const { status } = raw;
    if (status === 401) throw new VendorError('auth', 'cloro rejected the API key (401)');
    if (status === 403) {
      const code = (readJson(raw) as { error?: { code?: unknown } } | undefined)?.error?.code;
      if (typeof code === 'string' && CREDIT_CODES.has(code)) {
        throw new VendorError('out_of_credits', 'cloro account has no credits (403)');
      }
    }
    if (status === 429) throw new VendorError('rate_limited', 'cloro rate limit (429)', retryAfter);
    if (status >= 500) {
      throw new VendorError('unavailable', `cloro unavailable (${status})`, retryAfter);
    }
    throw new VendorError('other', `cloro returned HTTP ${status}`);
  }

  function okJson(raw: Raw): unknown {
    if (raw.status < 200 || raw.status >= 300) failFor(raw);
    const json = readJson(raw);
    if (json === undefined) throw new VendorError('other', 'unparseable_response');
    return json;
  }

  async function submit(tasks: VendorTask[]): Promise<VendorSubmitResult[]> {
    if (tasks.length === 0) return [];
    if (tasks.length > MAX_BATCH) {
      throw new RangeError(`cloro takes at most ${MAX_BATCH} tasks in one request`);
    }
    // The batch endpoint takes a bare array of tasks.
    const raw = await send('POST', '/v1/async/task/batch', tasks.map(buildBatchItem));
    const envelope = batchEnvelope.safeParse(okJson(raw));
    if (!envelope.success) throw new VendorError('other', 'unparseable_response');
    return matchResults(tasks, envelope.data.results);
  }

  async function poll(taskId: string): Promise<VendorPollResult> {
    const raw = await send('GET', `/v1/async/task/${encodeURIComponent(taskId)}`);
    // The vendor deletes finished tasks after 24 hours. Polling again cannot help.
    if (raw.status === 404) return failed('task_not_found');
    if (raw.status < 200 || raw.status >= 300) failFor(raw);
    return toPollResult(readJson(raw));
  }

  async function countries(engine: AiEngine): Promise<string[]> {
    const cached = countryCache.get(engine);
    if (cached && Date.now() - cached.at < COUNTRIES_TTL_MS) return [...cached.list];
    const raw = await send('GET', `/v1/countries?model=${COUNTRIES_MODEL[engine]}`);
    const parsed = countryList.safeParse(okJson(raw));
    if (!parsed.success) throw new VendorError('other', 'unparseable_response');
    const codes = parsed.data
      .map((c) => c.trim().toUpperCase())
      .filter((c) => COUNTRY_CODE.test(c));
    const list = [...new Set(codes)];
    // A fault of the vendor. In the cache it would last for 24 hours.
    if (list.length === 0) throw new VendorError('other', 'empty_country_list');
    countryCache.set(engine, { at: Date.now(), list });
    return [...list];
  }

  return { id: 'cloro', engines: AI_ENGINES, submit, poll, countries };
}

/** See VendorSubmitResult. The docs give no code for a 500, so every INTERNAL_ code counts as one. */
function refusalLabel(code: string): string {
  if (CREDIT_CODES.has(code)) return 'out_of_credits';
  return TRY_LATER_CODES.has(code) || code.startsWith('INTERNAL_') ? 'try_later' : code;
}

/** One result for each task given, matched by idempotency key. A task the response omits is not ok. */
function matchResults(tasks: VendorTask[], rawResults: unknown[]): VendorSubmitResult[] {
  const byKey = new Map<string, VendorSubmitResult>();
  const taskByKey = new Map(tasks.map((t) => [t.key, t]));
  for (const rawItem of rawResults) {
    const item = batchItem.safeParse(rawItem);
    if (!item.success) continue;
    const { data } = item;
    const key = data.task?.idempotencyKey ?? tasks[data.index]?.key;
    const task = key === undefined ? undefined : taskByKey.get(key);
    if (!key || !task) continue;
    if (data.success && data.task) {
      byKey.set(key, {
        key,
        ok: true,
        taskId: data.task.id,
        creditsToCharge: wholeCredits(data.credits?.creditsToCharge ?? ENGINE_CREDITS[task.engine]),
      });
      continue;
    }
    // The key is in use: an earlier request made the task. Its id is in the error details.
    const existing = data.error?.details?.taskId;
    if (data.error?.code === 'RESOURCE_ALREADY_EXISTS' && existing) {
      byKey.set(key, {
        key,
        ok: true,
        taskId: existing,
        creditsToCharge: ENGINE_CREDITS[task.engine],
      });
      continue;
    }
    byKey.set(key, { key, ok: false, error: refusalLabel(data.error?.code ?? 'unknown_error') });
  }
  return tasks.map((t) => byKey.get(t.key) ?? { key: t.key, ok: false, error: 'missing_result' });
}
