/**
 * Gets the findings from the GenReady API: starts a scan, waits until it is
 * complete, and reads the report. It returns a complete result or it throws.
 * A scan that did not finish must never look like a page without problems.
 */
import { URL } from 'node:url';
import { cameBackUnknown } from './gate.js';

const { AbortSignal } = globalThis;

const POLL_MS = 5_000;
const LIMIT_MS = 5 * 60_000;
const REQUEST_MS = 30_000;
// The server holds the first request for up to 90 seconds, and then compares
// the scan with the earlier ones.
const FIRST_REQUEST_MS = 120_000;
/** How often to read a report that does not say yet which findings came back. */
const REPORT_READS = 3;

/** After a 429 no scan started, so the first request can go again. */
const START_RETRIES = 3;
const MAX_RETRY_AFTER_S = 60;

const FINISHED = ['completed', 'failed', 'error', 'cancelled'];

/** Why there is no result. `setup`: the same will happen again until somebody changes a setting. */
export class CheckError extends Error {
  constructor(message, setup = false) {
    super(message);
    this.setup = setup;
  }
}

/**
 * Errors are explained in terms the person reading the log can act on. A 401
 * is a secret problem and a 402 is a billing problem; neither is a problem
 * with their pull request.
 */
function errorFor({ status, error }) {
  // The reason of a failed scan can end with a list of tips after an empty line.
  const reason = String(error?.message || `GenReady API returned ${status}`).split('\n\n')[0];

  if (['ANALYSIS_FAILED', 'ANALYSIS_CANCELLED'].includes(error?.code)) {
    return new CheckError(
      `GenReady could not scan the page: ${reason} This is not a regression, but nothing was checked.`,
    );
  }
  if (status === 401) {
    return new CheckError(
      `GenReady rejected the API key. Check the secret passed as api-key: ${reason}`,
      true,
    );
  }
  if (status === 402) {
    return new CheckError(`Out of API credits, so nothing was checked: ${reason}`, true);
  }
  if (status === 403) {
    return new CheckError(
      `This API key is missing a scope the check needs (analyze and report:read for url, domain:read for domain-id): ${reason}`,
      true,
    );
  }
  return new CheckError(reason, status >= 400 && status < 500 && !isTemporary({ status }));
}

function isTemporary({ status, error }) {
  return (
    status === 408 || status === 429 || (status >= 500 && !error?.code?.startsWith('ANALYSIS_'))
  );
}

/**
 * The text of a fetch error can hold the header, and so the key. Only a code
 * such as ENOTFOUND goes into the message.
 */
function noAnswer(err) {
  const code = [err?.cause?.code, err?.code].find((c) => /^[A-Z][A-Z0-9_]+$/.test(String(c)));
  const why = err?.name === 'TimeoutError' ? ' in time' : code ? ` (${code})` : '';
  return new CheckError(`GenReady did not answer${why}.`);
}

function redirected(location, apiUrl) {
  const target = location && URL.canParse(location, apiUrl) ? new URL(location, apiUrl).origin : '';
  return new CheckError(
    `The address in api-url redirects${target && ` to ${target}`}. This check does not follow it. Set api-url to the final address.`,
    true,
  );
}

/** `hide` takes the secrets out of an answer before anything reads it. */
async function request(
  { apiUrl, apiKey, fetch, hide = (text) => text },
  path,
  body,
  timeoutMs = REQUEST_MS,
) {
  let status;
  let text;
  let headers;
  try {
    const response = await fetch(`${apiUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      // The key and the scan belong to the address in api-url and to no other.
      redirect: 'manual',
    });
    ({ status, headers } = response);
    text = await response.text();
  } catch (err) {
    throw noAnswer(err);
  }
  if (status >= 300 && status < 400) throw redirected(headers.get('location'), apiUrl);

  const retryAfter = Number(headers.get('retry-after') ?? NaN);
  try {
    const { data, error } = JSON.parse(hide(text));
    return { status, retryAfter, data, error };
  } catch {
    // Not JSON: keep the status, never echo the raw text into the log.
    return { status, retryAfter };
  }
}

function withFindings(data) {
  if (Array.isArray(data?.findings)) return data;
  if (Array.isArray(data?.locked) && data.locked.includes('fixChecklist')) {
    throw new CheckError(
      'The plan of this API key does not include the findings, so this check has nothing to judge. See https://genready.ai/pricing',
      true,
    );
  }
  throw new CheckError(
    'The answer of GenReady has no list of findings. Check that api-url is the address of a GenReady API.',
    true,
  );
}

/** Starts the scan. Asks again after a 429, when the server says how long to wait. */
async function startScan(api, url, sleep) {
  for (let retries = 0; ; retries += 1) {
    const answer = await request(
      api,
      '/analyze',
      { url, options: { waitForCompletion: true } },
      FIRST_REQUEST_MS,
    );
    const mayRetry =
      answer.status === 429 && retries < START_RETRIES && answer.retryAfter <= MAX_RETRY_AFTER_S;
    if (!mayRetry) return answer;
    await sleep(Math.max(answer.retryAfter, 1) * 1000);
  }
}

/**
 * Scan one page and return its report.
 *
 * @param {{ apiUrl: string, apiKey: string, url: string, failOn: string, fetch: Function, sleep: (ms: number) => Promise<unknown>, now?: () => number, hide?: (text: string) => string }} input
 * @returns {Promise<Record<string, any>>}
 */
export async function checkUrl({ url, failOn, sleep, now = Date.now, ...api }) {
  const started = await startScan(api, url, sleep);
  const deadline = now() + LIMIT_MS;
  if (started.status >= 400) throw errorFor(started);
  const id = started.data?.reportId;
  if (!id) {
    throw new CheckError(
      'The address in api-url did not answer like the GenReady API. It must end with /api/v1.',
      true,
    );
  }

  const reportPath = `/reports/${encodeURIComponent(id)}`;
  let finished = started.status === 200;
  // The first answer has aiView since 0.1.3. A 202 does not tell the version.
  const isOldServer = finished && !('aiView' in started.data);
  let reads = 0;
  let lastProblem = '';

  /** The answer, or undefined when it is worth asking again. */
  const ask = async (path) => {
    let answer;
    try {
      answer = await request(api, path);
    } catch (err) {
      lastProblem = err.message;
      return undefined;
    }
    lastProblem = '';
    if (answer.status < 400) return answer;
    if (!isTemporary(answer)) throw errorFor(answer);
    lastProblem = errorFor(answer).message;
    return undefined;
  };

  for (;;) {
    if (!finished) {
      if (now() + POLL_MS > deadline) break;
      await sleep(POLL_MS);
      const answer = await ask(`${reportPath}/status`);
      finished = FINISHED.includes(answer?.data?.status);
    }
    if (finished) {
      // Read the report also after a 200: the first answer of an older server
      // does not say which findings came back. A failed scan answers 422 here.
      const answer = await ask(reportPath);
      if (answer?.status === 200) {
        const report = withFindings(answer.data);
        reads += 1;
        const isSettled = failOn === 'high' || !cameBackUnknown(report.findings);
        if (isSettled || reads === REPORT_READS) return { ...report, isOldServer };
      }
      if (now() + POLL_MS > deadline) break;
      await sleep(POLL_MS);
    }
  }

  throw new CheckError(
    `The scan was not complete after ${LIMIT_MS / 60_000} minutes, so nothing was checked.${lastProblem && ` Last problem: ${lastProblem}`}`,
  );
}

/**
 * Read the fix plan of the latest site analysis of a monitored site.
 *
 * @param {{ apiUrl: string, apiKey: string, domainId: string, fetch: Function, hide?: (text: string) => string }} input
 * @returns {Promise<Record<string, any>>}
 */
export async function checkDomain({ domainId, ...api }) {
  const answer = await request(api, `/domains/${encodeURIComponent(domainId)}/fix-plan`);
  if (answer.status >= 400) throw errorFor(answer);
  return withFindings(answer.data);
}
