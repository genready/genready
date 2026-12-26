import { describe, it, expect } from 'vitest';
import {
  answerTable,
  countTexts,
  judge,
  logProblems,
  memoryTable,
  MINUTE_HEAD,
  minuteRow,
  percentile,
  refusePublicHost,
  scanTable,
  shareInTime,
  summarize,
} from './load-tools.mjs';

describe('refusePublicHost', () => {
  it.each([
    'http://localhost:3940',
    'http://127.0.0.1:3940',
    'http://10.0.0.5',
    'http://172.18.0.3:5000/',
    'http://192.168.1.20',
    'http://[::1]:3940',
    'http://[fd00::5]:3940',
  ])('accepts %s', (address) => {
    expect(() => refusePublicHost(address)).not.toThrow();
  });

  it.each([
    'https://genready.ai',
    'https://www.genready.ai/pricing',
    'http://8.8.8.8',
    'http://172.32.0.1',
    'http://192.52.193.2',
    'http://0.0.0.0:5000',
    'http://[2606:4700::1111]',
    // Names can lead anywhere, also the ones that look local.
    'http://localhost.example.com',
    'http://app.localhost',
    'http://127.0.0.1.nip.io',
    'http://user@genready.ai',
    'http://localhost@genready.ai',
  ])('refuses %s', (address) => {
    expect(() => refusePublicHost(address)).toThrow(/does not send load to/);
  });

  it('refuses something that is not an address', () => {
    expect(() => refusePublicHost('genready.ai')).toThrow();
    expect(() => refusePublicHost('')).toThrow();
  });
});

describe('percentile', () => {
  it('gives the value that the share does not pass', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect([50, 95, 99, 100].map((share) => percentile(hundred, share))).toEqual([50, 95, 99, 100]);
    expect(percentile([1, 2, 3], 50)).toBe(2);
    expect(percentile([1, 2, 3, 4], 95)).toBe(4);
    expect(percentile([7], 50)).toBe(7);
    expect(percentile([], 95)).toBeNull();
  });
});

const answers = (...times: number[]) => times.map((ms, at) => ({ ms, at }));

describe('summarize', () => {
  it('counts an error, and leaves its time out of the times', () => {
    const list = [...answers(30, 10, 20), { ms: 30_000, at: 5, error: 'status 500' }];
    expect(summarize(list)).toEqual({
      count: 4,
      median: 20,
      p95: 30,
      p99: 30,
      slowest: 30,
      errors: 1,
    });
    expect(summarize([]).median).toBeNull();
  });
});

describe('shareInTime', () => {
  it('counts an error as an answer that did not come in time', () => {
    expect(shareInTime(answers(10, 1000, 1001, 5000), 1000)).toBe(50);
    expect(shareInTime([{ ms: 1, at: 0, error: 'status 502' }, ...answers(1)], 1000)).toBe(50);
    expect(shareInTime([], 1000)).toBe(0);
  });
});

describe('judge', () => {
  const fast = Array.from({ length: 100 }, (_, at) => ({ at, ms: 200 }));
  const good = {
    views: fast,
    scans: [{ status: 'complete' }],
    scansEnded: 99,
    restarts: [] as string[],
    control: answers(2, 3),
    late: [0, 1],
  };
  const failed = (run: object) =>
    judge({ ...good, ...run })
      .pass.filter(({ good: ok }: { good: boolean }) => !ok)
      .map(({ what }: { what: string }) => what);

  it('passes', () => {
    expect(judge(good)).toMatchObject({ code: 0, problems: [] });
    expect(failed({})).toEqual([]);
  });

  it('needs 95% of the page views in 1 second', () => {
    const slow = (count: number) =>
      fast.map((view, i) => (i % 20 < count ? { ...view, ms: 1001 } : view));
    expect(judge({ ...good, views: slow(1) }).code).toBe(0);
    expect(judge({ ...good, views: slow(2) }).code).toBe(1);
  });

  it('does not round up to a pass', () => {
    const views = Array.from({ length: 10_000 }, (_, at) => ({ at: 0, ms: at < 501 ? 2000 : 10 }));
    expect(judge({ ...good, views }).code).toBe(1);
  });

  it('counts the time with scans on its own, so a quiet end cannot hide it', () => {
    const views = fast.map((view) => (view.at < 5 ? { ...view, ms: 3000 } : view));
    expect(failed({ views, scansEnded: 50 })).toEqual([expect.stringMatching(/while scans run/)]);
  });

  it('fails for a restart and for a scan without a report', () => {
    expect(failed({ restarts: ['the server ended'] })).toEqual(['no restart']);
    for (const status of ['failed', 'refused', 'queued', 'not finished']) {
      expect(failed({ scans: [{ status }, { status: 'complete' }] })).toEqual(['no failed scan']);
    }
    expect(failed({ scans: [] })).toEqual(['no failed scan']);
  });

  it('has no rule for scans in a run without them', () => {
    const run = { ...good, planned: 0, scans: [], scansEnded: -Infinity };
    expect(judge(run).code).toBe(0);
    expect(judge({ ...run, restarts: ['the server ended'] }).code).toBe(1);
  });

  it('says that a run is not valid when the generator was slow, also when all is well', () => {
    expect(judge({ ...good, late: [0, 80] }).code).toBe(2);
    expect(judge({ ...good, control: answers(2, 400) }).code).toBe(2);
    expect(judge({ ...good, control: [{ at: 0, ms: 1, error: 'ECONNREFUSED' }] }).code).toBe(2);
    expect(judge({ ...good, control: [], late: [] }).code).toBe(2);
  });
});

describe('logProblems', () => {
  it('puts lines together that differ in a number or an id', () => {
    const log = [
      'Request 12 took 40 ms',
      'WARN pool near exhaustion: 2 left',
      'WARN pool near exhaustion: 1 left',
      'Error in 11111111-2222-4333-8444-555555555555',
      'Error in 21111111-2222-4333-8444-555555555555',
      'Error in 31111111-2222-4333-8444-555555555555',
    ].join('\n');
    expect(logProblems(log)).toEqual([
      ['Error in ID', 3],
      ['WARN pool near exhaustion: # left', 2],
    ]);
  });
});

describe('countTexts', () => {
  it('starts with the most frequent one', () => {
    expect(countTexts(['a', 'b', 'b'])).toEqual([
      ['b', 2],
      ['a', 1],
    ]);
  });
});

describe('memoryTable', () => {
  const MB = 2 ** 20;
  const line = (at: number, rss: number) => ({
    at,
    rss: rss * MB,
    heapUsed: 100 * MB,
    heapTotal: 150 * MB,
    external: 200 * MB,
    arrayBuffers: 20 * MB,
    open: { answers: 7, br: 5, gzip: 1 },
  });

  it('splits the memory, and takes the worst second of each step', () => {
    const rows = memoryTable([line(1000, 500), line(2000, 900), line(7000, 600)], 0).split('\n');
    expect(rows).toHaveLength(4);
    expect(rows[2].split('|').map((cell: string) => cell.trim())).toEqual([
      '',
      ...['2.0 s', '900', '100', '50', '200', '20', '550', '7', '5', '1'],
      '',
    ]);
  });

  it('stays short for a long run', () => {
    const lines = Array.from({ length: 1800 }, (_, i) => line(i * 1000, 500));
    expect(memoryTable(lines, 0, 14).split('\n').length).toBeLessThanOrEqual(17);
    expect(memoryTable([], 0).split('\n')).toHaveLength(2);
  });
});

describe('minuteRow', () => {
  it('uses only what belongs to its minute', () => {
    const from = 1_000_000;
    const MB = 2 ** 20;
    const sample = (seconds: number, cpuSeconds: number, serverSeconds: number) => ({
      at: from + seconds * 1000,
      cpuSeconds,
      serverSeconds,
      memory: (500 + seconds) * MB,
      server: 300 * MB,
    });
    const row = minuteRow(1, {
      from,
      views: [
        { at: from + 1, ms: 9000 },
        { at: from + 60_000, ms: 100 },
        { at: from + 90_000, ms: 300 },
        { at: from + 95_000, ms: 30_000, error: 'status 500' },
      ],
      samples: [sample(0, 0, 0), sample(61, 100, 50), sample(101, 160, 90), sample(130, 900, 900)],
      loop: [
        { at: from + 10, longest: 5000 },
        { at: from + 70_000, longest: 640 },
      ],
      scanEnds: [from + 5, from + 100_000, from + 500_000],
    });
    const cells = Object.fromEntries(
      MINUTE_HEAD.map((name: string, i: number) => [name + i, row[i]]),
    );
    expect(cells).toEqual({
      Minute0: 2,
      Views1: 3,
      '95%2': '300 ms',
      Slowest3: '300 ms',
      Errors4: 1,
      'Scans done5': 2,
      CPUs6: '1.50',
      'of it server7': '1.00',
      browser8: '0.50',
      Memory9: '601 MB',
      'of it server10': '300 MB',
      'Longest block11': '640 ms',
    });
  });

  it('works for a minute without anything', () => {
    const nothing = { from: 0, views: [], samples: [], loop: [], scanEnds: [] };
    expect(minuteRow(0, nothing)).toHaveLength(MINUTE_HEAD.length);
  });
});

describe('the tables', () => {
  it('leaves out a kind without answers', () => {
    const text = answerTable([
      ['home', answers(10, 20)],
      ['report', []],
    ]);
    expect(text).toMatch(/^\| home +\| 2 +\| 10 ms +\| 20 ms +\| 20 ms +\| 20 ms +\| 0 +\|$/m);
    expect(text).not.toMatch(/report/);
  });

  it('shows the scans by their kind, with the longest steps', () => {
    const scan = (kind: string, ms: number | null, stages = {}) => ({
      url: `http://site1-${kind}.load-check.test/`,
      status: ms === null ? 'failed' : 'complete',
      started: ms && 1000,
      ended: ms && 1000 + ms,
      stages,
    });
    const text = scanTable(
      [
        scan('small', 2000, { 'Fetch HTML': 900, 'Total Analysis Time': 2000 }),
        scan('small', 4000, { 'Fetch HTML': 1500, 'Content Signals': 300 }),
        scan('large', null),
      ],
      (host: string) => host.split(/[-.]/)[1],
    );
    expect(text).toMatch(
      /\| small +\| 2 +\| 2 +\| 2\.0 s +\| 4\.0 s +\| Fetch HTML 1\.5 s, Content Signals 0\.3 s \|/,
    );
    expect(text).toMatch(/\| large +\| 1 +\| 0 +\| - +\| - +\| - +\|/);
  });
});
