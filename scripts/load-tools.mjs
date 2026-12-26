/** The parts of scripts/load-check.mjs that only calculate. */
import { BlockList, isIP } from 'node:net';

// ── Where the load may go ──────────────────────────────────────────────────

const LOCAL = new BlockList();
LOCAL.addSubnet('127.0.0.0', 8, 'ipv4');
LOCAL.addSubnet('10.0.0.0', 8, 'ipv4');
LOCAL.addSubnet('172.16.0.0', 12, 'ipv4');
LOCAL.addSubnet('192.168.0.0', 16, 'ipv4');
LOCAL.addAddress('::1', 'ipv6');
LOCAL.addSubnet('fc00::', 7, 'ipv6');

/**
 * Throws for every address that is not this computer or a private network. A
 * name is refused too, whatever it leads to, because a name can lead anywhere.
 */
export function refusePublicHost(address) {
  const host = new URL(address).hostname.replace(/^\[|\]$/g, '');
  const version = isIP(host);
  if (host === 'localhost' || (version && LOCAL.check(host, `ipv${version}`))) return;
  throw new Error(
    `The load check does not send load to ${host}. It accepts only localhost and private addresses.`,
  );
}

// ── Numbers ────────────────────────────────────────────────────────────────

/** The value that `share` percent of the values do not pass. `sorted` goes from low to high. */
export function percentile(sorted, share) {
  if (!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil((share / 100) * sorted.length) - 1)];
}

/** `answers` have `ms`, and `error` when the visitor did not get the page. */
export function summarize(answers) {
  const good = answers.filter(({ error }) => !error);
  const sorted = good.map(({ ms }) => ms).sort((a, b) => a - b);
  return {
    count: answers.length,
    median: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    slowest: sorted.at(-1) ?? null,
    errors: answers.length - good.length,
  };
}

/** The share of the answers in percent that came in time. An error never does. */
export function shareInTime(answers, limitMs) {
  if (!answers.length) return 0;
  return (100 * answers.filter(({ ms, error }) => !error && ms <= limitMs).length) / answers.length;
}

/** The errors with their number, the most frequent first. */
export function countTexts(texts) {
  const counts = new Map();
  for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** The same message with another number or id is the same problem. */
export function logProblems(log, most = 15) {
  const lines = log
    .split('\n')
    .filter((line) => /error|warn|fail|time[d ]?out|exhaust|refus|crash|disconnect/i.test(line))
    .map((line) => line.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID').replace(/\d+/g, '#'))
    .map((line) => line.trim().slice(0, 200));
  return countTexts(lines).slice(0, most);
}

// ── The result ─────────────────────────────────────────────────────────────

export const LIMITS = {
  viewMs: 1000,
  viewShare: 95,
  /** The page views are only as good as the generator that measures them. */
  controlMs: 100,
  lateMs: 50,
};

const tenth = (value) => Math.floor(value * 10) / 10;

/**
 * The pass rule. `views` are the page views, each with `ms`, `at` and `error`.
 * `scansEnded` is the time when the last scan ended: after it, the page views
 * are easier, so the time before counts on its own too. A run without scans
 * (`planned` is 0) has no rule for them.
 */
export function judge({ views, scans, planned = 100, scansEnded, restarts, control, late }) {
  const share = (answers) => tenth(shareInTime(answers, LIMITS.viewMs));
  const during = views.filter(({ at }) => at <= scansEnded);
  const bad = scans.filter(({ status }) => status !== 'complete');
  const rule = `${LIMITS.viewShare}% of the page views answer within ${LIMITS.viewMs} ms`;
  const rules = [
    [rule, share(views) >= LIMITS.viewShare, `${share(views)}%`],
    ['no restart', restarts.length === 0, restarts[0] ?? 'none'],
  ];
  if (planned) {
    rules.push(
      [
        `${rule}, while scans run`,
        share(during) >= LIMITS.viewShare,
        `${share(during)}% of ${during.length}`,
      ],
      ['no failed scan', scans.length > 0 && !bad.length, `${bad.length} of ${scans.length}`],
    );
  }
  const pass = rules.map(([what, good, value]) => ({ what, good, value }));
  const slowControl = summarize(control);
  const lateBy = percentile(
    [...late].sort((a, b) => a - b),
    95,
  );
  const problems = [];
  if (!control.length || slowControl.errors || slowControl.p95 > LIMITS.controlMs) {
    problems.push(
      `the control page took ${slowControl.p95} ms (95%) with ${slowControl.errors} errors, more than ${LIMITS.controlMs} ms`,
    );
  }
  if (lateBy === null || lateBy > LIMITS.lateMs) {
    problems.push(`the generator started its requests ${lateBy} ms late (95%)`);
  }
  return { pass, problems, code: problems.length ? 2 : pass.every(({ good }) => good) ? 0 : 1 };
}

// ── Text ───────────────────────────────────────────────────────────────────

export const milliseconds = (value) => (value === null ? '-' : `${Math.round(value)} ms`);
export const seconds = (ms) => (ms === null ? '-' : `${(ms / 1000).toFixed(1)} s`);
export const megabytes = (bytes) => `${Math.round(bytes / 2 ** 20)} MB`;

/** A Markdown table that also reads well in a log. */
export function table(head, rows) {
  const all = [head, ...rows].map((row) => row.map(String));
  const widths = head.map((_, i) => Math.max(3, ...all.map((row) => row[i].length)));
  const line = (row) => `| ${row.map((cell, i) => cell.padEnd(widths[i])).join(' | ')} |`;
  return [line(all[0]), `|${widths.map((n) => '-'.repeat(n + 2)).join('|')}|`]
    .concat(all.slice(1).map(line))
    .join('\n');
}

export function answerTable(groups) {
  const head = ['What', 'Count', 'Median', '95%', '99%', 'Slowest', 'Errors'];
  const rows = groups
    .filter(([, answers]) => answers.length)
    .map(([name, answers]) => {
      const { count, median, p95, p99, slowest, errors } = summarize(answers);
      return [name, count, ...[median, p95, p99, slowest].map(milliseconds), errors];
    });
  return table(head, rows);
}

// ── What happened when ─────────────────────────────────────────────────────

const MINUTE = 60_000;
const difference = (samples, name) =>
  samples.length < 2 ? 0 : samples.at(-1)[name] - samples[0][name];
const highest = (values) => values.reduce((most, value) => Math.max(most, value), 0);

/** One minute as a row. `browser`: everything in the container that is not the server. */
export function minuteRow(minute, { from, views, samples, loop, scanEnds }) {
  const start = from + minute * MINUTE;
  const inside = ({ at }) => at >= start && at < start + MINUTE;
  const seen = views.filter(inside);
  const { p95, slowest, errors } = summarize(seen);
  const measured = samples.filter(inside);
  const time = difference(measured, 'at') / 1000;
  const cpus = (name) => (time ? difference(measured, name) / time : 0);
  const [all, server] = [cpus('cpuSeconds'), cpus('serverSeconds')];
  return [
    minute + 1,
    seen.length,
    milliseconds(p95),
    milliseconds(slowest),
    errors,
    scanEnds.filter((at) => at < start + MINUTE).length,
    all.toFixed(2),
    server.toFixed(2),
    Math.max(0, all - server).toFixed(2),
    megabytes(highest(measured.map(({ memory }) => memory))),
    megabytes(highest(measured.map((sample) => sample.server))),
    milliseconds(highest(loop.filter(inside).map(({ longest }) => longest))),
  ];
}

export const MINUTE_HEAD = [
  'Minute',
  'Views',
  '95%',
  'Slowest',
  'Errors',
  'Scans done',
  'CPUs',
  'of it server',
  'browser',
  'Memory',
  'of it server',
  'Longest block',
];

/**
 * What the memory of the server consists of, at most `most` rows. `Other` is what
 * Node does not count: free memory that did not go back to the system, threads, code.
 */
export function memoryTable(loop, from, most = 24) {
  const end = loop.at(-1)?.at ?? from;
  const step = Math.max(5000, (end - from) / most);
  const rows = [...Map.groupBy(loop, ({ at }) => Math.floor((at - from) / step)).values()].map(
    (lines) => {
      // The worst second of the step, with everything from the same moment.
      const line = lines.reduce((a, b) => (b.rss > a.rss ? b : a));
      const { rss, heapUsed, heapTotal, external, arrayBuffers, open } = line;
      return [
        seconds(line.at - from),
        ...[rss, heapUsed, heapTotal - heapUsed, external, arrayBuffers],
        rss - heapTotal - external,
        open.answers,
        open.br,
        open.gzip,
      ].map((cell, i) => (i > 0 && i < 7 ? Math.round(cell / 2 ** 20) : cell));
    },
  );
  return table(MEMORY_HEAD, rows);
}

const MEMORY_HEAD = [
  'After',
  'Server MB',
  'Heap used',
  'Heap free',
  'External',
  'of it buffers',
  'Other',
  'Open answers',
  'Open brotli',
  'Open gzip',
];

/** Not steps of their own: they hold the other ones. */
const WHOLE = /Total/;

/** One row for each kind of scanned page. `kindOf` reads it from the address. */
export function scanTable(rows, kindOf) {
  const kinds = Map.groupBy(rows, ({ url }) => kindOf(new URL(url).hostname));
  const lines = [...kinds].map(([kind, scans]) => {
    const times = scans.filter(({ ended }) => ended).map(({ started, ended }) => ended - started);
    times.sort((a, b) => a - b);
    const steps = new Map();
    for (const { stages } of scans) {
      for (const [name, ms] of Object.entries(stages ?? {})) {
        if (!WHOLE.test(name)) steps.set(name, Math.max(steps.get(name) ?? 0, ms));
      }
    }
    const longest = [...steps].sort((a, b) => b[1] - a[1]).slice(0, 3);
    return [
      kind,
      scans.length,
      scans.filter(({ status }) => status === 'complete').length,
      seconds(percentile(times, 50)),
      seconds(times.at(-1) ?? null),
      longest.map(([name, ms]) => `${name} ${seconds(ms)}`).join(', ') || '-',
    ];
  });
  return table(['Page', 'Scans', 'Complete', 'Median', 'Slowest', 'Longest steps'], lines);
}
