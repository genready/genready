import { describe, it, expect } from 'vitest';
import { compare } from './load-compare.mjs';
import { sections, SHORT_HEAD, shortResult } from './load-report.mjs';
import { judge } from './load-tools.mjs';

const from = 1_800_000_000_000;
const MB = 2 ** 20;
const views = Array.from({ length: 40 }, (_, i) => ({ at: from + i * 1500, ms: 100 + i }));
const row = (kind: string, more = {}) => ({
  id: kind,
  url: `http://site1-${kind}.load-check.test/`,
  status: 'complete',
  error: null,
  created: from,
  started: from + 20_000,
  ended: from + 25_000,
  extractor: 'trafilatura',
  stages: { 'Content Signals': 800 },
  ...more,
});
const sample = (at: number, more = {}) => ({
  at: from + at,
  memory: 900 * 2 ** 20,
  server: 500 * 2 ** 20,
  cpuSeconds: at / 1000,
  serverSeconds: at / 2000,
  heldBackSeconds: at / 1000,
  killed: 0,
  queueFull: 7 + at / 1000,
  ...more,
});

function makeRun(more: Record<string, unknown> = {}) {
  const run = {
    from,
    runMs: 60_000,
    cpus: 2,
    memoryMb: 1400,
    views,
    answers: { home: views, '  file (js, css)': [{ at: from, ms: 5 }] } as Record<string, object[]>,
    scans: [{ id: 'small', status: 'complete' }],
    rows: [row('small')],
    restarts: [] as string[],
    samples: [sample(0), sample(59_000)],
    loop: [
      {
        at: from + 30_000,
        longest: 640,
        blocks: [{ from: 5, to: 25, ms: 640 }],
        ...{ rss: 700 * MB, heapUsed: 100 * MB, heapTotal: 150 * MB, external: 400 * MB },
        arrayBuffers: 5 * MB,
        allocated: 2048 * MB,
        open: { answers: 90, br: 80, gzip: 0 },
      },
    ],
    name: 'test',
    memories: [
      {
        at: from + 30_000,
        memory: { rss: 700 * MB, heapUsed: 100 * MB },
        after: { rss: 650 * MB, heapUsed: 40 * MB },
        places: [{ bytes: 3 * MB, way: ['send file:///app/dist/index.js:5', 'toText'] }],
      },
    ],
    profiles: [
      {
        startTime: 0,
        nodes: [
          { id: 1, children: [2], callFrame: { functionName: '(root)', url: '', lineNumber: -1 } },
          {
            id: 2,
            callFrame: { functionName: 'countWords', url: '/app/dist/index.js', lineNumber: 6 },
          },
        ],
        samples: [2, 2],
        timeDeltas: [10, 10],
      },
    ] as object[],
    generator: { cpus: 0.31, longestBlock: 12 },
    controlAnswers: [{ at: from, ms: 2 }],
    computer: [['Processor', 'Test']],
    ...more,
  };
  const verdict = judge({
    views: run.views,
    scans: run.scans,
    scansEnded: from + 25_000,
    restarts: run.restarts,
    control: run.controlAnswers,
    late: [1],
  });
  return { ...run, verdict };
}

function report(more = {}) {
  const all: [string, string][] = sections(makeRun(more));
  return {
    titles: all.map(([title]) => title),
    text: all.map((part) => part.join('\n')).join('\n'),
  };
}

describe('sections', () => {
  it('starts with the result and has every number of the pass rule', () => {
    const { titles, text } = report();
    expect(titles[0]).toBe('Result of "test" with 2 CPUs: PASSED');
    expect(text).toMatch(/ok: 95% of the page views answer within 1000 ms \(100%\)/);
    expect(text).toMatch(/Done after 1 minutes +\| 1 of 1/);
    expect(text).toMatch(/One scan, without waiting +\| median 5\.0 s, slowest 5\.0 s/);
    expect(text).toMatch(/Waiting time of the last one +\| 20\.0 s/);
    expect(text).toMatch(/Highest memory, server and browser +\| 900 MB of 1400 MB/);
    expect(text).toMatch(/The longest +\| 640 ms/);
    expect(text).toMatch(/Time held back by the CPU limit +\| 59\.0 s/);
    expect(text).toMatch(/640 ms at minute 0\.5 \(2 samples\): countWords dist\/index\.js:7/);
    expect(text).toMatch(/It used 0\.31 CPUs/);
    expect(text).toMatch(/30\.0 s \| 700 +\| 100 +\| 50 +\| 400 +\| 5 +\| 150 +\| 90 +\| 80 /);
    expect(text).toMatch(/3\.0 \| send dist\/index\.js:5 > toText/);
  });

  it('names what went wrong', () => {
    const { titles, text } = report({
      scans: [
        { id: 'small', status: 'failed' },
        { status: 'refused', error: 'did not start: status 429' },
      ],
      rows: [
        row('small', {
          status: 'failed',
          error: 'Too slow',
          ended: null,
          started: null,
          stages: null,
        }),
      ],
      restarts: ['the server ended: exit code 137', '/health: 6000 ms'],
      answers: { home: [{ at: from, ms: 1, error: 'status 502' }] },
    });
    expect(titles[0]).toBe('Result of "test" with 2 CPUs: FAILED');
    expect(text).toMatch(/FAIL: no restart \(the server ended: exit code 137\)/);
    expect(text).toMatch(/also: \/health: 6000 ms/);
    expect(text).toMatch(/1 x home: status 502/);
    expect(text).toMatch(/failed http:\/\/site1-small\.load-check\.test\/ Too slow/);
    expect(text).toMatch(/did not start: status 429/);
  });

  it('still works when the app crashed at once', () => {
    const { text } = report({
      samples: [],
      loop: [],
      profiles: [],
      memories: [],
      rows: [],
      answers: {},
      views: [],
    });
    expect(text).toMatch(/The server ended too early/);
  });
});

describe('compare', () => {
  it('puts all runs into one table, also one without a result', () => {
    const short = JSON.parse(JSON.stringify(shortResult(makeRun())));
    expect(short.row).toHaveLength(SHORT_HEAD.length);
    const text = compare([
      { folder: 'load-check a', short },
      { folder: 'load-check b', short: null },
    ]);
    expect(text).toMatch(/\| test +\| pass +\| no +\| 137 ms +\| 0 +\| 1 of 1 +\| 640 ms/);
    expect(text).toMatch(/\| 700 +\| 100 +\| 400 +\| 150 +\| 90 +\| 80 +\| 700 /);
    expect(short.row.at(-1)).toBe(59);
    expect(text).toMatch(/load-check b: no result/);
    expect(text).toMatch(
      /## test[^]*What the memory[^]*In the heap after 30\.0 s: 100 MB, without garbage 40 MB[^]*countWords/,
    );
  });

  it('separates the page views by the scans that ran', () => {
    const scan = (kind: string, start: number, end: number) =>
      row(kind, { started: from + start, ended: from + end });
    const run = makeRun({
      rows: [scan('large', 0, 10_000), scan('small', 5000, 30_000)],
      views: [5000, 9000, 20_000, 50_000].map((at) => ({
        at: from + at,
        ms: at < 6000 ? 3000 : 5,
      })),
    });
    const [title, text] = shortResult(run).parts[0];
    expect(title).toBe('Page views within 1 second');
    expect(text.split('\n')).toEqual([
      '- 50.0% of 2 while a big page is scanned',
      '- 100.0% of 1 while other scans run',
      '- 100.0% of 1 while no scan runs',
    ]);
  });

  it('says when the server ended', () => {
    const run = makeRun({ restarts: ['the server ended: exit code 137'] });
    expect(shortResult(run).row.slice(0, 3)).toEqual(['test', 'FAIL', 'after 59.0 s']);
    expect(
      shortResult(makeRun({ loop: [], samples: [], profiles: [], memories: [] })).row,
    ).toHaveLength(SHORT_HEAD.length);
  });
});
