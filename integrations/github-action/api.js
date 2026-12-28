/**
 * Gets the findings from the GenReady API: starts a scan, waits until it is
 * complete, and reads the report. It returns a complete result or it throws.
 * A scan that did not finish must never look like a page without problems.
 */
import { cameBackUnknown } from './gate.js';

const { AbortSignal } = globalThis;

const POLL_MS = 5_000;
const LIMIT_MS = 5 * 60_000;
const REQUEST_MS = 30_000;
// The server holds the first request for up to 90 seconds.
const FIRST_REQUEST_MS = 120_000;
/** How often to read a report that does not say yet which findings came back. */
const REPORT_READS = 3;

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

async function request({ apiUrl, apiKey, fetch }, path, body, timeoutMs = REQUEST_MS) {
  let status;
  let text;
  try {
    const response = await fetch(`${apiUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    text = await response.text();
  } catch (err) {
    throw new CheckError(`GenReady did not answer: ${err?.cause?.message ?? err?.message ?? err}`);
  }
  try {
    const { data, error } = JSON.parse(text);
    return { status, data, error };
  } catch {
    // Not JSON: keep the status, never echo the raw text into the log.
    return { status };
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

const cannotTell = () =>
  new CheckError(
    'GenReady found high or critical problems, but did not say whether they were fixed before. So this check cannot rule out a regression. Run it again. With domain-id, start a new site analysis first.',
  );

/**
 * Scan one page and return its report.
 *
 * @param {{ apiUrl: string, apiKey: string, url: string, failOn: string, fetch: Function, sleep: (ms: number) => Promise<unknown>, now?: () => number }} input
 * @returns {Promise<Record<string, any>>}
 */
export async function checkUrl({ url, failOn, sleep, now = Date.now, ...api }) {
  const deadline = now() + LIMIT_MS;

  const started = await request(
    api,
    '/analyze',
    { url, options: { waitForCompletion: true } },
    FIRST_REQUEST_MS,
  );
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
        if (!cameBackUnknown(report.findings, failOn)) return report;
        reads += 1;
        if (reads === REPORT_READS) throw cannotTell();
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
 * @param {{ apiUrl: string, apiKey: string, domainId: string, failOn: string, fetch: Function }} input
 * @returns {Promise<Record<string, any>>}
 */
export async function checkDomain({ domainId, failOn, ...api }) {
  const answer = await request(api, `/domains/${encodeURIComponent(domainId)}/fix-plan`);
  if (answer.status >= 400) throw errorFor(answer);
  const plan = withFindings(answer.data);
  if (cameBackUnknown(plan.findings, failOn)) throw cannotTell();
  return plan;
}
