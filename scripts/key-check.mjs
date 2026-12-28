/**
 * How far does one free Gemini key go? Scans public pages in a row in a new
 * copy and prints, for each page, if the report has AI text or why it has none.
 * The key comes from GEMINI_TEST_KEY and is never printed.
 */
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Copy, Visitor } from './stack-copy.mjs';
import {
  createFirstAccount,
  newAccount,
  start,
  startScan,
  VERSION,
  waitFor,
} from './stack-steps.mjs';

const KEY = process.env.GEMINI_TEST_KEY?.trim();
if (!KEY) throw new Error('GEMINI_TEST_KEY is empty');
if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${KEY}`);

const PAGES = [
  'https://genready.ai/pricing',
  'https://www.python.org/about/',
  'https://nodejs.org/en/about',
  'https://www.postgresql.org/about/',
  'https://www.debian.org/intro/about',
  'https://www.gnu.org/philosophy/free-sw.html',
  'https://www.w3.org/about/',
  'https://www.mozilla.org/en-US/about/manifesto/',
  'https://docs.github.com/en/get-started/start-your-journey/about-github-and-git',
  'https://react.dev/learn',
  'https://vite.dev/guide/',
  'https://expressjs.com/',
  'https://www.sqlite.org/about.html',
  'https://nginx.org/en/',
  'https://curl.se/docs/faq.html',
  'https://www.kernel.org/',
  'https://letsencrypt.org/about/',
  'https://www.rust-lang.org/',
  'https://go.dev/doc/',
  'https://www.iana.org/help/example-domains',
];
const AFTER_A_WAIT = ['https://www.docker.com/company/', 'https://www.apache.org/foundation/'];

const count = (text, pattern) => (text.match(pattern) ?? []).length;

/** Only the names and values of the limits, never the whole answer of Google. */
function limits(logs) {
  const found = new Map();
  for (const part of logs.split('quotaId').slice(1)) {
    const id = /^\W+(\w[\w-]*)/.exec(part)?.[1];
    const value = /quotaValue\W+(\d+)/.exec(part)?.[1];
    if (id) found.set(`${id} = ${value ?? '?'}`, (found.get(`${id} = ${value ?? '?'}`) ?? 0) + 1);
  }
  return [...found].map(([limit, times]) => `${limit} (${times} times)`);
}

async function scanOne(copy, visitor, url, label) {
  const from = Date.now();
  const before = await copy.logs('app');
  const { status, data, text } = await startScan(visitor, url);
  if (status !== 200) return { label, url, state: `not started: ${status} ${text.slice(0, 150)}` };
  const last = await waitFor(240, async () => {
    const answer = await visitor.api(`/api/report/${data.jobId}/status`);
    return /^(complete|failed|cancelled)$/.test(answer.data?.status) && answer.data;
  });
  const seconds = Math.round((Date.now() - from) / 1000);
  const { data: report } = await visitor.api(`/api/report/${data.jobId}`);
  const row = await copy.sql(
    `select coalesce(ai_prompt_results->'ai_status'->>'reason', 'has AI text') from analysis_reports where id = '${data.jobId}'`,
  );
  const logs = (await copy.logs('app')).slice(before.length);
  return {
    label,
    url,
    state: last?.status ?? 'no end in 240 s',
    seconds,
    ai: row.trim(),
    score: report?.finalScores?.overall,
    refused: count(logs, /request failed \(HTTP 429\)/g),
    otherErrors: [...new Set(logs.match(/request failed \(HTTP (?!429)\d+\)/g) ?? [])].join(' '),
  };
}

const show = (r) =>
  console.log(
    `${r.label.padEnd(5)} ${String(r.ai).padEnd(14)} ${r.state.padEnd(9)} ${String(r.seconds).padStart(4)} s  score ${r.score}  429: ${r.refused} ${r.otherErrors ?? ''}  ${r.url}`,
  );

const composeText = readFileSync('docker-compose.yml', 'utf8');
const copy = new Copy({ name: 'key', port: 3939, version: VERSION, composeText });
try {
  copy.write('.env', `GEMINI_API_KEY=${KEY}\nGEMINI_MODEL=${process.env.TEST_MODEL ?? ''}\n`);
  await start(copy, 'the copy with the key starts');
  const visitor = new Visitor(copy.url());
  await createFirstAccount(visitor, newAccount());
  const doctor = await copy.compose('exec', '-T', 'app', 'node', 'dist/cli.js', 'doctor');
  console.log(
    doctor.text
      .replaceAll(KEY, '[key]')
      .split('\n')
      .filter((l) => /gemini|AI/i.test(l))
      .join('\n'),
  );

  const rows = [];
  const from = Date.now();
  for (const [i, url] of PAGES.entries()) {
    const row = await scanOne(copy, visitor, url, `${i + 1}`);
    rows.push(row);
    show(row);
  }
  console.log(
    `\n20 pages in ${Math.round((Date.now() - from) / 1000)} s, ${rows.filter((r) => r.ai === 'has AI text').length} with AI text`,
  );
  // A limit for a minute is gone now, a limit for a day is not.
  await sleep(90_000);
  for (const [i, url] of AFTER_A_WAIT.entries())
    show(await scanOne(copy, visitor, url, `+${i + 1}`));

  const logs = await copy.logs('app');
  const summary = await copy.sql(
    "select left(ai_prompt_results->'semantic_summary'->>'result', 300) from analysis_reports where ai_prompt_results->'semantic_summary'->>'result' is not null limit 4",
  );
  console.log(`\nexamples of the AI text:\n${summary}`);
  console.log(
    `\nprompts done: ${count(logs, /Completed prompt/g)}, HTTP 429 lines: ${count(logs, /HTTP 429/g)}`,
  );
  const waits = logs.match(/next try is in [\d.]+ s/g) ?? [];
  console.log(
    `waits before a new try: ${waits.length}: ${waits.map((w) => w.replace(/[^\d.]/g, '')).join(', ')}`,
  );
  console.log(`limits that Google named:\n${limits(logs).join('\n') || 'none'}`);
  const stats = await copy.sql(
    "select coalesce(ai_prompt_results->'ai_status'->>'reason', 'has AI text'), count(*) from analysis_reports group by 1",
  );
  console.log(`reports:\n${stats}`);
  if (logs.includes(KEY)) throw new Error('THE LOG OF THE APP CONTAINS THE KEY');
  console.log('the log of the app does not contain the key');
} catch (err) {
  console.log(String(err.message).replaceAll(KEY, '[key]'));
  process.exitCode = 1;
} finally {
  await copy.remove();
}
