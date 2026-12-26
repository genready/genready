/** The text of a load check: what was measured, and where to look when it is too slow. */
import { BIG_KINDS, kindOf } from './load-pages.mjs';
import { busiest, explainBlock, readProfiles } from './load-profile.mjs';
import {
  answerTable,
  countTexts,
  LIMITS,
  megabytes,
  memoryTable,
  milliseconds,
  MINUTE_HEAD,
  minuteRow,
  percentile,
  scanTable,
  seconds,
  shareInTime,
  summarize,
  table,
} from './load-tools.mjs';

const RESULTS = ['PASSED', 'FAILED', 'NOT VALID, run it again'];
const values = (rows) => table(['What', 'Value'], rows);
const bullets = (lines, empty) => lines.map((line) => `- ${line}`).join('\n') || empty;
const highest = (list, name) => list.reduce((most, one) => Math.max(most, one[name]), 0);

const middleAndEnd = (times) => {
  times.sort((a, b) => a - b);
  return `median ${seconds(percentile(times, 50))}, slowest ${seconds(times.at(-1) ?? null)}`;
};

function resultSection({ verdict, restarts, cpus, name }) {
  const lines = verdict.pass.map(
    ({ what, good, value }) => `${good ? 'ok' : 'FAIL'}: ${what} (${value})`,
  );
  lines.push(...restarts.slice(1, 4).map((why) => `also: ${why}`));
  lines.push(...verdict.problems.map((why) => `not valid: ${why}`));
  return [`Result of "${name}" with ${cpus} CPUs: ${RESULTS[verdict.code]}`, bullets(lines)];
}

function viewSections({ views, answers }) {
  const names = Object.keys(answers).sort((a, b) => a.startsWith(' ') - b.startsWith(' '));
  const groups = names.map((name) => [name, answers[name]]);
  const errors = groups.flatMap(([name, list]) =>
    list.filter(({ error }) => error).map(({ error }) => `${name.trim()}: ${error}`),
  );
  const most = countTexts(errors).slice(0, 20);
  return [
    [
      'Page views, and below them the requests that come with a page',
      answerTable([['all page views', views], ...groups]),
    ],
    [
      'Errors',
      bullets(
        most.map(([text, n]) => `${n} x ${text}`),
        'None.',
      ),
    ],
  ];
}

function scanSections({ from, runMs, scans, rows }) {
  const done = rows.filter(({ ended }) => ended);
  const waits = done.map(({ created, started }) => started - created);
  const lastEnd = done.length ? highest(done, 'ended') - from : null;
  const others = done.filter(({ extractor }) => extractor !== 'trafilatura');
  const bad = [
    ...scans.filter(({ status }) => status === 'refused').map(({ error }) => error),
    ...rows
      .filter(({ status }) => status !== 'complete')
      .map(({ status, url, error }) => `${status} ${url} ${error ?? ''}`),
  ];
  return [
    [
      'Scans',
      values([
        [
          `Done after ${runMs / 60_000} minutes`,
          `${done.filter(({ ended }) => ended <= from + runMs).length} of ${scans.length}`,
        ],
        [
          'One scan, without waiting',
          middleAndEnd(done.map(({ started, ended }) => ended - started)),
        ],
        [
          'From the click to the report',
          middleAndEnd(done.map(({ created, ended }) => ended - created)),
        ],
        ['Waiting time of the last one', seconds(waits.length ? Math.max(...waits) : null)],
        ['The last scan ended after', seconds(lastEnd)],
        ['Text not from the usual extractor', others.length],
      ]),
    ],
    ['Scans by the kind of page', scanTable(rows, kindOf)],
    ['Scans that did not end well', bullets(bad.slice(0, 10), 'None.')],
  ];
}

const queueFullTimes = (samples) =>
  samples.length ? samples.at(-1).queueFull - samples[0].queueFull : '-';

function machineSection({ samples, memoryMb }) {
  const [first, last] = [samples[0], samples.at(-1)];
  return [
    'Memory and CPU',
    values([
      [
        'Highest memory, server and browser',
        `${megabytes(highest(samples, 'memory'))} of ${memoryMb} MB`,
      ],
      ['Highest memory of the server alone', megabytes(highest(samples, 'server'))],
      ['Processes that the kernel ended for memory', last?.killed ?? '-'],
      ['Times that a new connection found the queue of the server full', queueFullTimes(samples)],
      [
        'Time held back by the CPU limit',
        last ? `${(last.heldBackSeconds - first.heldBackSeconds).toFixed(1)} s` : '-',
      ],
    ]),
  ];
}

function loopSection(loop) {
  const blocks = loop.flatMap((line) => line.blocks);
  const counts = [100, 500, 1000, 5000].map((ms) => [
    `Blocks of ${ms} ms or more`,
    blocks.filter((block) => block.ms >= ms).length,
  ]);
  return [
    'Blocks of the event loop (nobody gets an answer meanwhile)',
    values([['The longest', milliseconds(highest(loop, 'longest'))], ...counts]),
  ];
}

/** Written when the server had much memory, and at its end. Only the JavaScript heap. */
function heapSections({ memories, from }, most = 10) {
  return memories.map(({ at, memory, after, places }) => [
    `In the heap after ${seconds(at - from)}: ${megabytes(memory.heapUsed)}, without garbage ` +
      `${megabytes(after.heapUsed)} (the server has ${megabytes(memory.rss)})`,
    table(
      ['MB', 'Made by (the last name made it)'],
      places
        .slice(0, most)
        .map(({ bytes, way }) => [(bytes / 2 ** 20).toFixed(1), way.map(shortPlace).join(' > ')]),
    ),
  ]);
}

const shortPlace = (name) =>
  name.replace(/file:\/\/\S*\/(node_modules|dist)\//, (_, folder) =>
    folder === 'dist' ? 'dist/' : '',
  );

function profileSections({ loop, from, profiles }) {
  if (!profiles.length) return [['CPU profile', 'There is none. The server ended too early.']];
  const read = readProfiles(profiles);
  const { busyPercent, own, total } = busiest(read);
  const functions = (list) =>
    table(
      ['Time', 'Function'],
      list.map(({ name, percent }) => [`${percent}%`, name]),
    );
  const blocks = loop
    .flatMap(({ at, blocks: some }) => some.map((block) => ({ ...block, at })))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 10)
    .map((block) => {
      const { samples, path } = explainBlock(read, block);
      const minute = ((block.at - from) / 60_000).toFixed(1);
      const way = path.slice(-6).join(' > ') || 'no function has half of the time';
      return `${block.ms} ms at minute ${minute} (${samples} samples): ${way}`;
    });
  return [
    ['The longest blocks, and what the app did in them', bullets(blocks, 'None.')],
    [
      `Functions with the most time of their own (the app was busy ${busyPercent}% of the time)`,
      functions(own),
    ],
    ['Functions with the most time, with everything that they call', functions(total)],
  ];
}

/**
 * All sections, each with a title and a text. `views` and `answers` come from the
 * visitors, `samples` from outside the container, `loop` from the probe in the
 * app, and `rows` from the database.
 */
export function sections(run) {
  const { from, views, samples, loop, rows, generator, controlAnswers, computer } = run;
  const scanEnds = rows.filter(({ ended }) => ended).map(({ ended }) => ended);
  const picture = { from, views, samples, loop, scanEnds };
  const minutes = Math.ceil(((samples.at(-1)?.at ?? from) - from) / 60_000);
  return [
    resultSection(run),
    ['Run', values(computer)],
    ...viewSections(run),
    ...scanSections(run),
    machineSection(run),
    loopSection(loop),
    ['What the memory of the server consists of', memoryTable(loop, from)],
    ...heapSections(run),
    [
      'Minute by minute',
      table(
        MINUTE_HEAD,
        Array.from({ length: minutes }, (_, i) => minuteRow(i, picture)),
      ),
    ],
    ...profileSections(run),
    [
      'The load generator',
      `${answerTable([['control page', controlAnswers]])}\n\nIt used ${generator.cpus.toFixed(2)} CPUs. ` +
        `Its own longest block: ${milliseconds(generator.longestBlock)}.`,
    ],
  ];
}

/** The numbers to compare runs with (scripts/load-compare.mjs), and what explains them. */
export function shortResult(run) {
  const { name, verdict, views, rows, scans, loop, samples, restarts, from, profiles, memories } =
    run;
  const peak = loop.reduce((a, b) => (b.rss > a.rss ? b : a), loop[0] ?? {});
  const open = loop.map((line) => line.open);
  // The one with the most memory, not the one after the quiet time at the end.
  const [fullest] = [...memories].sort((a, b) => b.memory.rss - a.memory.rss);
  const mb = (bytes = 0) => Math.round(bytes / 2 ** 20) || '-';
  const { p95, errors } = summarize(views);
  const time = samples.length ? (samples.at(-1).at - samples[0].at) / 1000 : 0;
  const cpu = time ? (samples.at(-1).serverSeconds - samples[0].serverSeconds) / time : 0;
  const ended = restarts.find((why) => why.startsWith('the server ended'));
  return {
    row: [
      name,
      ['pass', 'FAIL', 'not valid'][verdict.code],
      ended ? `after ${seconds(samples.at(-1).at - from)}` : 'no',
      milliseconds(p95),
      errors,
      `${rows.filter(({ status }) => status === 'complete').length} of ${scans.length}`,
      milliseconds(highest(loop, 'longest')),
      cpu.toFixed(2),
      mb(peak.rss),
      ...['heapUsed', 'external'].map((part) => mb(highest(loop, part))),
      mb(peak.rss - peak.heapTotal - peak.external),
      highest(open, 'answers'),
      highest(open, 'br'),
      mb(loop.at(-1)?.rss),
      loop.length ? ((loop.at(-1).allocated - loop[0].allocated) / 2 ** 30).toFixed(1) : '-',
      queueFullTimes(samples),
    ],
    parts: [
      ['Page views within 1 second', bullets(viewsByScans(run))],
      ['What the memory of the server consists of', memoryTable(loop, from, 14)],
      ...(fullest ? heapSections({ from, memories: [fullest] }, 6) : []),
      ...(profiles.length ? [topFunctions(profiles)] : []),
    ],
  };
}

/** Are the page views slow all the time, or only while a big page is scanned? */
function viewsByScans({ views, rows }) {
  const scans = rows.filter(({ started }) => started);
  const big = scans.filter(({ url }) => BIG_KINDS.includes(kindOf(new URL(url).hostname)));
  const during = (list, at) => list.some((scan) => scan.started <= at && at <= (scan.ended ?? at));
  const groups = Map.groupBy(views, ({ at }) =>
    during(big, at)
      ? 'a big page is scanned'
      : during(scans, at)
        ? 'other scans run'
        : 'no scan runs',
  );
  return [...groups].map(
    ([when, list]) =>
      `${shareInTime(list, LIMITS.viewMs).toFixed(1)}% of ${list.length} while ${when}`,
  );
}

function topFunctions(profiles) {
  const { own, busyPercent } = busiest(readProfiles(profiles), 8);
  const list = own.map(({ name, percent }) => `${percent}% ${name}`);
  return [`Most time in the main thread (busy ${busyPercent}% of the time)`, bullets(list)];
}

export const SHORT_HEAD = [
  'Run',
  'Result',
  'Server ended',
  'Views 95%',
  'Errors',
  'Scans',
  'Longest block',
  'CPUs',
  'Highest MB',
  'heap used',
  'external',
  'other',
  'open answers',
  'open brotli',
  'MB at the end',
  'GB made',
  'queue full',
];
