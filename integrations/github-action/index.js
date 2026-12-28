/**
 * The GenReady check, as a GitHub Action.
 *
 * Scans a URL (a deploy preview, usually), reports what it found on the pull
 * request, and fails the job only for problems a machine can prove. The
 * decision about what blocks lives in gate.js and is tested; this file is the
 * plumbing around it, and api.js talks to GenReady.
 *
 * No dependencies on purpose: Node 20+ has fetch, and a published Action with
 * no node_modules has nothing to install and nothing to audit.
 */
import { appendFileSync, readFileSync } from 'node:fs';
// Imported rather than taken from the global scope, so this file states every
// runtime capability it uses.
import process from 'node:process';
import { URL } from 'node:url';
import { CheckError, checkDomain, checkUrl } from './api.js';
import { count, limitsOf, selectBlocking, summarize, COMMENT_MARKER, OLD_SERVER } from './gate.js';

const say = (message) => process.stdout.write(`${message}\n`);
const warn = (message) => process.stderr.write(`${message}\n`);

// Global since Node 18, but there is no module to import it from, so name it
// once here rather than reaching for an undeclared global three times.
const { fetch } = globalThis;
const sleep = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

const DEFAULT_API_URL = 'https://genready.ai/api/v1';

function input(name, fallback = '') {
  const value = process.env[`INPUT_${name.toUpperCase().replace(/-/g, '_')}`];
  return value === undefined || value === '' ? fallback : value.trim();
}

/**
 * Takes the secrets out of a text. GitHub hides them only in the log, and a
 * comment on a public pull request is read by everybody. An address of a
 * preview can hold a password or a token too.
 */
function hide(text) {
  const url = input('url');
  // As it was typed, and as a server writes it.
  const forms = [url, URL.canParse(url) ? new URL(url).href : ''];
  const hidden = [
    // A real one is long. Hiding a letter would only destroy the text.
    ...[input('api-key'), input('github-token')].map((s) => [s.length >= 8 && s, '***']),
    ...forms.map((form) => [form.match(/\/\/([^/?#]*@)/)?.[1], '']),
    ...forms.map((form) => [form.match(/[?#].+$/)?.[0], '?...']),
  ];
  return hidden.reduce(
    (result, [secret, mask]) => (secret ? result.replaceAll(secret, mask) : result),
    String(text),
  );
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${hide(value)}\n`);
  }
}

/** One line for the runner. A line break in a reason must not start another command. */
function command(name, message) {
  const text = hide(message).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  warn(`::${name}::${text}`);
}

function fail(message) {
  command('error', message);
  process.exit(1);
}

/** Replace our previous comment rather than adding another one on every push. */
async function upsertComment(token, repo, prNumber, body) {
  const issues = `${process.env.GITHUB_API_URL || 'https://api.github.com'}/repos/${repo}/issues`;
  const base = `${issues}/${prNumber}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };
  const marked = `${COMMENT_MARKER}\n${body}`;

  const existing = await fetch(`${base}/comments?per_page=100`, { headers })
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []);

  const mine = Array.isArray(existing)
    ? existing.find((c) => typeof c.body === 'string' && c.body.includes(COMMENT_MARKER))
    : null;

  const target = mine ? `${issues}/comments/${mine.id}` : `${base}/comments`;

  const res = await fetch(target, {
    method: mine ? 'PATCH' : 'POST',
    headers,
    body: JSON.stringify({ body: marked }),
  });

  if (!res.ok) {
    // A missing comment is not worth failing a build over: the job summary
    // carries the same content, and comment permissions vary by trigger.
    command('warning', `Could not post the comment (${res.status}). The job summary has it.`);
  }
}

function pullRequestNumber() {
  if (!process.env.GITHUB_EVENT_PATH) return null;
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    return event?.pull_request?.number ?? null;
  } catch {
    return null;
  }
}

/** The job summary and the comment of the pull request. */
async function publish(result) {
  const body = summarize({ ...result, url: result.url && hide(result.url) });
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${body}\n`);
  }
  const prNumber = pullRequestNumber();
  const token = input('github-token');
  if (input('comment', 'true') === 'true' && prNumber && token && process.env.GITHUB_REPOSITORY) {
    // The text of the error can hold the token.
    await upsertComment(token, process.env.GITHUB_REPOSITORY, prNumber, body).catch(() =>
      command('warning', 'Could not post the comment. The job summary has it.'),
    );
  }
}

/** The text of an unknown error can hold a secret, so only its name is shown. */
const unexpected = (err) => `The GenReady check stopped on an unexpected error (${err?.name}).`;

/**
 * There is no result. Say so in the comment too: the one from an earlier push
 * can still say that all is well. `never` promises not to fail the job, so it
 * fails only for a setup that somebody has to correct.
 */
async function notChecked(err, { url, failOn }) {
  const reason = err instanceof CheckError ? err.message : unexpected(err);
  await publish({ notChecked: reason, url });
  if (failOn === 'never' && !err?.setup) {
    command('warning', `GenReady did not check this change: ${reason}`);
    return;
  }
  fail(reason);
}

async function main() {
  const apiKey = input('api-key');
  if (!apiKey) fail('api-key is required. Pass a GenReady API key, usually from a secret.');

  const url = input('url');
  const domainId = input('domain-id');
  if (Boolean(url) === Boolean(domainId)) {
    fail('Pass exactly one of url or domain-id.');
  }

  const apiUrl = input('api-url', DEFAULT_API_URL).replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(apiUrl) || !URL.canParse(apiUrl)) {
    fail('api-url must be a full address, for example https://genready.example.com/api/v1');
  }
  const failOn = input('fail-on', 'regressed');
  if (!['regressed', 'high', 'never'].includes(failOn)) {
    fail(`fail-on must be regressed, high or never. Got: ${failOn}`);
  }

  let data;
  try {
    if (!/^[\x21-\x7e]+$/.test(apiKey)) {
      throw new CheckError(
        'The api-key has a space, a line break or another character that a key cannot have. Store the secret again, with the key only.',
        true,
      );
    }
    const { username, password } = new URL(apiUrl);
    if (username || password) {
      throw new CheckError(
        'api-url must not have a user name or a password. Pass the address without them.',
        true,
      );
    }
    const api = { apiUrl, apiKey, fetch, hide };
    data = url
      ? await checkUrl({ ...api, url, failOn, sleep })
      : await checkDomain({ ...api, domainId });
  } catch (err) {
    return notChecked(err, { url, failOn });
  }

  const { findings } = data;
  const blocking = selectBlocking(findings, failOn);
  // The report is on the server that made it: genready.ai or a self-hosted copy.
  const reportUrl = data.reportId
    ? `${new URL(apiUrl).origin}/report/${encodeURIComponent(data.reportId)}`
    : '';
  const { gaps, notes } = limitsOf(data, { isSite: !url, failOn });

  output('findings-count', findings.length);
  output('blocking-count', blocking.length);
  output('report-url', reportUrl);
  await publish({
    findings,
    blocking,
    url,
    reportUrl,
    failOn,
    gaps,
    notes: data.isOldServer ? [...notes, OLD_SERVER] : notes,
  });
  if (data.isOldServer) command('warning', OLD_SERVER);
  for (const note of notes) command('notice', note);

  if (blocking.length > 0) {
    fail(
      `${count(blocking.length, 'AI-readiness problem')} found that ${blocking.length === 1 ? 'fails' : 'fail'} this job (fail-on: ${failOn}). See the job summary.`,
    );
  }
  if (gaps.length > 0) {
    const reason = `A part was not checked: ${gaps.join(' ')}`;
    if (failOn !== 'never') fail(reason);
    command('warning', reason);
  }

  const verdict = failOn === 'never' || gaps.length > 0 ? 'report only' : 'nothing blocking';
  say(`GenReady: ${count(findings.length, 'finding')}, ${verdict}.`);
}

main().catch((err) => fail(unexpected(err)));
