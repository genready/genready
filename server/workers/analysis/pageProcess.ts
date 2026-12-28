/**
 * Limits the work for very large pages: runs a long step of a scan in a second
 * process.
 *
 * A normal page stays in the app: a process needs time to start, and memory.
 * One runs at a time, with a limit for its memory and its time. When it reaches
 * a limit, cannot start, or its scan must stop, the promise rejects, and the
 * caller takes its simpler way to read the page.
 *
 * It is not a worker thread, because threads share the memory settings of the app.
 *
 * The work goes to the input of the process, and the answer comes back on a pipe
 * of its own (ANSWER_PIPE). It is not the channel of `fork`: Node reads that one
 * itself, so the app cannot handle an answer that Node cannot read.
 *
 * During a deploy, the app that still runs starts the file of the new version. So
 * the names of the steps and the form of the work and of the answer stay the same
 * between two versions, or the file needs a new name.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { deserialize, serialize } from 'node:v8';
import { scanStopSignal } from '../../utils/scanStop';
import { START_LINE } from './pageProcessStart';
import type { PageSteps } from './pageSteps';

export interface PageWork {
  step: keyof PageSteps;
  args: unknown[];
}

export type PageAnswer = { result: unknown } | { error: string };

export interface ProcessLimits {
  heapMb: number;
  timeMs: number;
}

const LIMITS: ProcessLimits = { heapMb: 600, timeMs: 60_000 };

/** The number of the pipe for the answer. pageProcess.entry.ts writes to it. */
const ANSWER_PIPE = 3;

/** build-server.js puts the file next to the server. The source tree runs with tsx or vitest. */
const PROCESS_FILE = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './pageProcess.entry.ts' : './pageProcess.js',
    import.meta.url,
  ),
);

/** Settles when the last process ended, and never rejects. */
let last: Promise<void> = Promise.resolve();

/** Runs one of the steps of pageSteps.ts, after the steps that were asked for before. */
export function inPageProcess<K extends keyof PageSteps>(
  step: K,
  ...args: Parameters<PageSteps[K]>
): Promise<Awaited<ReturnType<PageSteps[K]>>> {
  const stop = scanStopSignal();
  const before = last;
  const result = orStop(before, stop).then(() =>
    runProcess(PROCESS_FILE, { step, args }, LIMITS, stop),
  );
  // A step that left the line does not end the wait of the next one. No value stays here.
  last = Promise.allSettled([before, result]).then(() => undefined);
  return result as Promise<Awaited<ReturnType<PageSteps[K]>>>;
}

/** Waits for `work`, but rejects at once when the scan stops. */
async function orStop<T>(work: Promise<T>, stop?: AbortSignal): Promise<T> {
  if (!stop) return work;
  let onStop: (() => void) | undefined;
  const stopped = new Promise<never>((_, reject) => {
    onStop = () => reject(new Error('The scan stops'));
    if (stop.aborted) onStop();
    else stop.addEventListener('abort', onStop, { once: true });
  });
  try {
    return await Promise.race([stopped, work]);
  } finally {
    if (onStop) stop.removeEventListener('abort', onStop);
  }
}

/** Starts the process, and settles after it ended. Exported for the tests. */
export async function runProcess(
  file: string,
  work: PageWork,
  { heapMb, timeMs }: ProcessLimits,
  stop?: AbortSignal,
): Promise<unknown> {
  const node = [process.execPath, `--max-old-space-size=${heapMb}`];
  if (file.endsWith('.ts')) node.push('--import', 'tsx');
  const child = spawn('/bin/sh', ['-c', START_LINE, ...node, file], {
    // It reads pages of other people, so it gets no keys and no database address.
    env: {},
    // The caller logs one warning, so the messages of the process are not needed.
    stdio: ['pipe', 'ignore', 'ignore', 'pipe'],
  });
  if (child.pid === undefined) throw (await once(child, 'error'))[0];
  const ended = once(child, 'close');
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    const error = new Error(`The page process did not finish in ${timeMs} ms`);
    timer = setTimeout(() => reject(error), timeMs);
  });
  try {
    return await orStop(Promise.race([answerOf(child, work), tooLate]), stop);
  } finally {
    clearTimeout(timer);
    child.kill('SIGKILL');
    await ended;
  }
}

/** Sends the work, and reads the answer when the process ended. */
async function answerOf(child: ChildProcess, work: PageWork): Promise<unknown> {
  const parts: Buffer[] = [];
  const output = child.stdio[ANSWER_PIPE] as Readable;
  output.on('data', (part: Buffer) => parts.push(part));
  // A process that ends early closes its pipes. Its exit code says enough.
  for (const pipe of [child.stdin!, output]) pipe.on('error', () => undefined);
  child.stdin!.end(serialize(work));

  const [code, signal] = await once(child, 'close');
  if (code !== 0) throw new Error(`The page process ended without a result (${signal ?? code})`);
  return readAnswer(Buffer.concat(parts));
}

function readAnswer(bytes: Buffer): unknown {
  let answer: unknown;
  let cause: unknown;
  try {
    answer = deserialize(bytes);
  } catch (error) {
    cause = error;
  }
  if (answer !== null && typeof answer === 'object') {
    if ('result' in answer) return answer.result;
    if ('error' in answer && typeof answer.error === 'string') throw new Error(answer.error);
  }
  throw new Error('The answer of the page process has an unknown form', { cause });
}
