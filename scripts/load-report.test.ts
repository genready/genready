import { describe, it, expect } from 'vitest';
import { sections } from './load-report.mjs';
import { judge } from './load-tools.mjs';

const from = 1_800_000_000_000;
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
  ...more,
});

function report(more: Record<string, unknown> = {}) {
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
    loop: [{ at: from + 30_000, longest: 640, blocks: [{ from: 5, to: 25, ms: 640 }] }],
    profile: {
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
    } as object | null,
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
  const all: [string, string][] = sections({ ...run, verdict });
  return {
    titles: all.map(([title]) => title),
    text: all.map((part) => part.join('\n')).join('\n'),
  };
}

describe('sections', () => {
  it('starts with the result and has every number of the pass rule', () => {
    const { titles, text } = report();
    expect(titles[0]).toBe('Result with 2 CPUs: PASSED');
    expect(text).toMatch(/ok: 95% of the page views answer within 1000 ms \(100%\)/);
    expect(text).toMatch(/Done after 1 minutes +\| 1 of 1/);
    expect(text).toMatch(/One scan, without waiting +\| median 5\.0 s, slowest 5\.0 s/);
    expect(text).toMatch(/Waiting time of the last one +\| 20\.0 s/);
    expect(text).toMatch(/Highest memory, server and browser +\| 900 MB of 1400 MB/);
    expect(text).toMatch(/The longest +\| 640 ms/);
    expect(text).toMatch(/Time held back by the CPU limit +\| 59\.0 s/);
    expect(text).toMatch(/640 ms at minute 0\.5 \(2 samples\): countWords dist\/index\.js:7/);
    expect(text).toMatch(/It used 0\.31 CPUs/);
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
    expect(titles[0]).toBe('Result with 2 CPUs: FAILED');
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
      profile: null,
      rows: [],
      answers: {},
      views: [],
    });
    expect(text).toMatch(/A server that crashes does not write it/);
  });
});
