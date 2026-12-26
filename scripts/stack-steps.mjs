/** The options, the checks and the steps that more than one part of scripts/stack-test.mjs uses. */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { Visitor } from './stack-copy.mjs';

export const { values: options } = parseArgs({
  options: {
    version: { type: 'string' },
    port: { type: 'string', default: '3939' },
    // The page must run JavaScript, or the browser of the copy has nothing to do.
    'scan-url': { type: 'string', default: 'https://example.com/' },
    // Default: the last release on GitHub.
    'upgrade-from': { type: 'string' },
    'skip-browsers': { type: 'boolean', default: false },
    // Only the commands of the README and of the guide.
    docs: { type: 'boolean', default: false },
    // The same, with the files and the images of the last release.
    published: { type: 'boolean', default: false },
  },
});
export const VERSION = options.published ? 'latest' : (options.version ?? 'stack-test');
export const SCAN_URL = new URL(options['scan-url']);

// ── Checks ─────────────────────────────────────────────────────────────────

export const failures = [];
export const numbers = [];

const shown = (value) => {
  const text = value instanceof RegExp ? `text like ${value}` : JSON.stringify(value);
  return String(text).slice(0, 5000);
};

/** `expected` is a value, or a pattern for a text. Goes on after a failure. */
export function check(what, expected, came) {
  const good =
    expected instanceof RegExp ? expected.test(String(came)) : isDeepStrictEqual(came, expected);
  if (good) {
    console.log(`ok    ${what}`);
    return true;
  }
  console.log(`FAIL  ${what}\n      expected: ${shown(expected)}\n      came:     ${shown(came)}`);
  failures.push(what);
  return false;
}

/** For what the next steps need. */
export function need(what, expected, came) {
  if (!check(what, expected, came)) throw new Error('The next steps need this. They did not run.');
}

/** For the summary, and for the numbers in the guide. */
export function note(what, value) {
  numbers.push([what, value]);
  console.log(`      ${what}: ${value}`);
}

export async function waitFor(seconds, look) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await look();
    if (value || Date.now() > end) return value;
    await sleep(1000);
  }
}

// ── Steps that more than one part uses ─────────────────────────────────────

export const newAccount = () => ({
  username: 'owner',
  email: 'owner@example.com',
  password: `Aa1-${randomUUID()}`,
});

export async function createFirstAccount(visitor, account) {
  const before = await visitor.api('/api/public-settings');
  need('the copy says that it has no account yet', true, before.data?.firstAccount);
  const { status, data } = await visitor.post('/api/auth/register', account);
  need('the first account can sign up', 200, status);
  check('the first account is the admin', 'admin', data?.user?.role);
}

export async function start(copy, what) {
  const result = await copy.start();
  if (result.code) console.log(result.text);
  need(what, 0, result.code);
  return result.seconds;
}

/** Commands of a page, one after the other, as a person types them. Gives back what each one showed. */
export async function follow(copy, lines, variables) {
  const shown = [];
  for (const line of lines) {
    const { code, text } = await copy.shell(line, variables);
    if (code) console.log(text);
    need(`the guide: ${line.replaceAll('\n', '; ')}`, 0, code);
    shown.push(text);
  }
  return shown;
}

export const signIn = (visitor, { email, password }) =>
  visitor.post('/api/auth/login', { username: email, password });

export const startScan = (visitor, url) => visitor.post('/api/analyze', { url });

/** Scans the page and reads the report. */
export async function scan(visitor, url = SCAN_URL.href) {
  const { status, data, text } = await startScan(visitor, url);
  need(`a scan of ${url} starts`, 200, status === 200 ? status : `${status} ${text}`);
  const id = data.jobId;
  const last = await waitFor(180, async () => {
    const answer = await visitor.api(`/api/report/${id}/status`);
    return /^(complete|failed|cancelled)$/.test(answer.data?.status) && answer.data;
  });
  if (last?.status !== 'complete') {
    const direct = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!direct?.ok) console.log(`      ${url} does not answer this computer either. Is it down?`);
  }
  need('the scan ends with a report', 'complete', last ? last.status : 'nothing in 180 seconds');
  const report = await visitor.api(`/api/report/${id}`);
  need('the report opens', 200, report.status);
  const score = report.data?.finalScores?.overall;
  need('the report has a score from 1 to 100', true, (score >= 1 && score <= 100) || `${score}`);
  return { id, report: report.data };
}

/** The smallest PNG file: 1 pixel. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** Something in each volume, with a token that the copy encrypts. */
export async function addData(copy, visitor) {
  const { id: reportId, report } = await scan(visitor);
  const key = await visitor.post('/api/keys', { name: 'stack test' });
  need('an API key can be made', 201, key.status);
  const webhook = await visitor.post('/api/webhooks', {
    apiKeyId: key.data.id,
    url: SCAN_URL.href,
  });
  need('a webhook with an encrypted secret can be made', 201, webhook.status);
  const form = new FormData();
  form.append('image', new Blob([PICTURE], { type: 'image/png' }), 'me.png');
  const avatar = await visitor.post('/api/profile/avatar', form);
  need('a profile picture can be saved', 200, avatar.status);
  const setting = { id: 'stack_test', value: randomUUID() };
  const saved = await visitor.post('/api/admin/settings', setting);
  need('a setting of the admin can be saved', 200, saved.status);
  return {
    reportId,
    report,
    apiKey: key.data.key,
    webhookId: webhook.data.id,
    avatar: avatar.data.user.avatar,
    setting,
    secrets: await secretsHash(copy),
  };
}

const secretsHash = (copy) => copy.sh('sha256sum secrets/secrets.json');

/** `visitor` still has the cookies from before the restart or the upgrade. */
export async function checkData(copy, visitor, account, data) {
  const me = await visitor.api('/api/auth/user');
  check('the browser is still signed in', account.email, me.data?.email);
  const again = new Visitor(copy.url());
  need('the account can sign in again', 200, (await signIn(again, account)).status);
  const report = await again.api(`/api/report/${data.reportId}`);
  check(
    'the report is still there, with the same score',
    { status: 200, score: data.report.finalScores.overall },
    { status: report.status, score: report.data?.finalScores?.overall },
  );
  check('the secrets are the same', data.secrets, await secretsHash(copy));
  // The server decrypts the secret before it sends. The page then refuses the request.
  const test = await again.post(`/api/webhooks/${data.webhookId}/test`, {});
  check(
    'the stored webhook secret can be decrypted',
    { status: 200, sent: true },
    { status: test.status, sent: typeof test.data?.statusCode === 'number' || test.text },
  );
  const picture = await again.call(data.avatar);
  check('the profile picture is still there', true, picture.body.equals(PICTURE));
  const setting = await again.api(`/api/admin/settings/${data.setting.id}`);
  check('the setting of the admin is still there', data.setting.value, setting.data?.value);
}
