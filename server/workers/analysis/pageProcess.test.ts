import type * as ChildProcess from 'node:child_process';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bundleTo, ROOT } from '../../tests/helpers/bundle';
import { SCAN_PAGES } from '../../tests/fixtures/scanPages';

const { logged, processes } = vi.hoisted(() => ({
  logged: [] as string[],
  processes: { started: 0, running: 0, most: 0 },
}));

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof ChildProcess>();
  const spawn = (...args: Parameters<typeof real.spawn>) => {
    const child = real.spawn(...args);
    processes.started++;
    processes.most = Math.max(processes.most, ++processes.running);
    child.once('exit', () => processes.running--);
    return child;
  };
  return { ...real, spawn };
});
vi.mock('../../utils/logger', () => ({
  workerLogger: { info: vi.fn(), warn: (_: unknown, text?: string) => logged.push(text ?? '') },
}));
// The text extractor is down, so extractReadableContent uses Readability.
vi.mock('../../services/extractorService', () => ({
  extractContent: async () => ({ success: false, error: 'down' }),
}));

import { stopScanWaits, withScanStop } from '../../utils/scanStop';
import { convertHtmlToMarkdown, extractReadableContent, removeCSSFromHTML } from './htmlProcessing';
import { readArticle, toMarkdown, withoutCss, type PageSteps } from './pageSteps';
import { inPageProcess, runProcess } from './pageProcess';
import { START_LINE } from './pageProcessStart';

const URL_OF_PAGE = 'https://example.test/post';
const ENTRY = 'server/workers/analysis/pageProcess.entry.ts';
const LIMITS = { heapMb: 400, timeMs: 60_000 };
const WORK = { step: 'toMarkdown' as const, args: ['<h1>a</h1>'] };

/** A very large page: more than LARGE_PAGE_CHARS characters. */
const veryLarge = `<html><head><title>Bikes</title><style>.a{}</style></head><body><article>${`<h2 class="a">Part</h2><p style="x">${'Acme sells red bikes & more. '.repeat(400)}</p>`.repeat(100)}</article></body></html>`;

const PAGES: Record<string, string> = {
  article: SCAN_PAGES.cookieBody,
  empty: '',
  signs: `<article><h1>A "b" & 'c' < d</h1><p>${'\u00a0* _x_ [y](z) `code` \\ # 1. '.repeat(200)}</p></article>`,
  scripts: `<article><p>${'日本語 العربية \u{1F600} é\u0301 '.repeat(200)}</p></article>`,
  halves: `<article><p>${'a\ud83d b\ude00\ude00 '.repeat(200)}</p></article>`,
  table: `<table><tr><th>a<th>b</tr>${'<tr><td>1<td>2</tr>'.repeat(300)}</table>`,
  list: `<ol start="3">${'<li>one<ul><li>two</ul>'.repeat(1_100)}</ol><pre><code class="language-js">a\n b</code></pre>`,
  veryLarge,
};

afterEach(() => {
  logged.length = 0;
  Object.assign(processes, { started: 0, most: 0 });
});

describe('a step in a second process', { timeout: 60_000 }, () => {
  // A bundle starts four times as fast as the source file.
  let bundle = '';
  beforeAll(async () => {
    bundle = await bundleTo('genready-page-', ENTRY);
  });
  afterAll(() => rmSync(bundle, { recursive: true, force: true }));

  it.each(Object.entries(PAGES))('gives the same result: %s', async (_name, html) => {
    const file = path.join(bundle, 'dist/pageProcess.entry.js');
    const inProcess = (step: keyof PageSteps, ...args: string[]) =>
      runProcess(file, { step, args }, LIMITS);
    const article = await inProcess('readArticle', html, URL_OF_PAGE);
    const css = await inProcess('withoutCss', html);
    const markdown = await inProcess('toMarkdown', html);
    expect(article).toEqual(await readArticle(html, URL_OF_PAGE));
    expect(css).toBe(await withoutCss(html));
    expect(markdown).toBe(await toMarkdown(html));
    expect(processes).toEqual({ started: 3, running: 0, most: 1 });
  });

  it('runs one at a time', async () => {
    const pages = ['<h1>a</h1>', '<h2>b</h2>', '<h3>c</h3>'];
    expect(await Promise.all(pages.map((html) => inPageProcess('toMarkdown', html)))).toEqual([
      '# a',
      '## b',
      '### c',
    ]);
    expect(processes).toEqual({ started: 3, running: 0, most: 1 });
  });

  /** Runs a file with this code in place of the steps. */
  const run = (code: string, limits = LIMITS) => {
    const file = path.join(bundle, 'dist/other.js');
    writeFileSync(file, `import fs from 'node:fs'; import v8 from 'node:v8'; ${code}`);
    return runProcess(file, WORK, limits);
  };
  const answer = (value: string) => run(`fs.writeFileSync(3, v8.serialize(${value}))`);

  it('ends at the memory limit', async () => {
    const work = run('const list = []; for (;;) list.push([list.length]);', {
      ...LIMITS,
      heapMb: 60,
    });
    await expect(work).rejects.toThrow('without a result');
    expect(processes.running).toBe(0);
  });

  it('ends at the time limit', async () => {
    const work = run('setInterval(() => {}, 1_000);', { ...LIMITS, timeMs: 500 });
    await expect(work).rejects.toThrow('500 ms');
    expect(processes.running).toBe(0);
  });

  it('rejects when its file is missing', async () => {
    const missing = path.join(ROOT, 'missing.js');
    await expect(runProcess(missing, WORK, LIMITS)).rejects.toThrow('without a result (1)');
    expect(processes.running).toBe(0);
  });

  it('rejects with the error of the step', async () => {
    const noText = 5 as unknown as string;
    const { message } = await toMarkdown(noText).then(
      () => new Error('no error'),
      (error: Error) => error,
    );
    expect(message).not.toBe('no error');
    await expect(inPageProcess('toMarkdown', noText)).rejects.toThrow(message);
  });

  it.each(['"a text"', '5', 'null', '[]', '{}', '{ error: 5 }'])(
    'rejects an answer in another form: %s',
    async (value) => {
      await expect(answer(value)).rejects.toThrow('unknown form');
      expect(processes.running).toBe(0);
    },
  );

  it.each([
    ['no bytes', '[]'],
    ['bytes of another form', '[1, 2, 3]'],
    ['a part of an answer', `v8.serialize({ result: 'a text' }).subarray(0, 12)`],
  ])('rejects an answer that it cannot read: %s', async (_name, bytes) => {
    const work = run(`fs.writeFileSync(3, Buffer.from(${bytes}))`);
    await expect(work).rejects.toThrow('unknown form');
  });

  it('gets none of the settings of the app', async () => {
    vi.stubEnv('SESSION_SECRET', 'a');
    const names = await answer('{ result: Object.keys(process.env) }');
    vi.unstubAllEnvs();
    expect(names).not.toContain('SESSION_SECRET');
    expect(names).not.toContain('PATH');
  });

  it('writes no core file at the limit', async () => {
    expect(await answer('{ result: process.report.getReport().userLimits }')).toMatchObject({
      core_file_size_blocks: { soft: 0 },
    });
  });

  const SCORE = '/proc/self/oom_score_adj';
  it.skipIf(!existsSync(SCORE))('is the first one to end when memory is low', async () => {
    const score = await answer(`{ result: fs.readFileSync('${SCORE}', 'utf8') }`);
    expect(score).toBe('1000\n');
  });

  it.each([
    ['a value that the system refuses', 'echo 1000', 'echo no-number'],
    ['a system without this file', '/proc/self/oom_score_adj', '/missing/file'],
  ])('starts without a message also with %s', (_name, part, other) => {
    expect(START_LINE).toContain(part);
    const line = START_LINE.replace(part, other);
    const { stdout, stderr, status } = spawnSync('/bin/sh', ['-c', line, 'echo', 'started'], {
      encoding: 'utf8',
    });
    expect({ stdout, stderr, status }).toEqual({ stdout: 'started\n', stderr: '', status: 0 });
  });

  const isRunning = () => vi.waitFor(() => expect(processes.running).toBe(1));

  it('ends when its scan stops, and the next step gets its turn', async () => {
    await withScanStop('scan', async () => {
      const running = inPageProcess('toMarkdown', '<p>a</p>');
      const stopped = expect(running).rejects.toThrow('The scan stops');
      await isRunning();
      stopScanWaits('scan');
      await stopped;
      expect(processes.running).toBe(0);
      await expect(inPageProcess('toMarkdown', '<p>a</p>')).rejects.toThrow('The scan stops');
    });
    expect(processes.started).toBe(1);
    expect(await inPageProcess('toMarkdown', '<h1>a</h1>')).toBe('# a');
  });

  it('leaves the line at once when its scan stops', async () => {
    const first = inPageProcess('toMarkdown', '<h1>first</h1>');
    await isRunning();
    await withScanStop('scan', async () => {
      const waiting = inPageProcess('toMarkdown', '<p>a</p>');
      const last = inPageProcess('toMarkdown', '<p>b</p>');
      const stopped = Promise.all(
        [waiting, last].map((step) => expect(step).rejects.toThrow('The scan stops')),
      );
      stopScanWaits('scan');
      await stopped;
    });
    expect(processes).toMatchObject({ started: 1, running: 1 });
    // The step after them still waits for the first one.
    const next = inPageProcess('toMarkdown', '<h1>next</h1>');
    expect(await Promise.all([first, next])).toEqual(['# first', '# next']);
    expect(processes).toEqual({ started: 2, running: 0, most: 1 });
  });
});

describe('the steps of a scan', { timeout: 60_000 }, () => {
  it('use no process for a normal page', async () => {
    const html = SCAN_PAGES.cookieBody;
    const { cleanedHtml } = await extractReadableContent(html, URL_OF_PAGE);
    await convertHtmlToMarkdown(await removeCSSFromHTML(cleanedHtml!));
    expect(processes.started).toBe(0);
  });

  it('use one process after the other for a very large page', async () => {
    const { cleanedHtml, _extractionMethod } = await extractReadableContent(veryLarge, URL_OF_PAGE);
    expect(_extractionMethod).toBe('readability-emergency');
    const markdown = await convertHtmlToMarkdown(await removeCSSFromHTML(cleanedHtml!));
    expect(markdown).toBe(await toMarkdown(await withoutCss(cleanedHtml!)));
    expect(processes).toEqual({ started: 3, running: 0, most: 1 });
  });

  it('take the simple text, with one warning, when the process gives no result', async () => {
    await withScanStop('scan', async () => {
      stopScanWaits('scan');
      const markdown = await convertHtmlToMarkdown(veryLarge);
      expect(markdown).toMatch(/^Bikes \.a\{\} Part Acme sells red bikes & more\./);
      expect(logged).toEqual(['HTML to markdown conversion failed']);
    });
  });
});

describe('the process in the bundle of build-server.js', () => {
  let folder = '';
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('works as the app runs it', { timeout: 60_000 }, async () => {
    const entries = {
      index: 'server/workers/analysis/pageProcess.ts',
      pageProcess: ENTRY,
    };
    expect(readFileSync(path.join(ROOT, 'build-server.js'), 'utf8')).toContain(
      `pageProcess: resolve(__dirname, '${entries.pageProcess}')`,
    );
    folder = await bundleTo('genready-page-', entries);
    writeFileSync(
      path.join(folder, 'run.js'),
      `import { inPageProcess } from './dist/index.js';
       const say = (e) => console.log(e.message);
       await inPageProcess('toMarkdown', '<h1>a</h1>').then(console.log, say);`,
    );
    const run = () =>
      spawnSync(process.execPath, ['run.js'], { cwd: folder, encoding: 'utf8' }).stdout;
    expect(run()).toBe('# a\n');
    rmSync(path.join(folder, 'dist/pageProcess.js'));
    expect(run()).toBe('The page process ended without a result (1)\n');
  });
});
