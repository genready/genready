/** The process that pageProcess.ts starts: runs one step, writes its result and ends. */
import { readFileSync, writeFileSync } from 'node:fs';
import { deserialize, serialize } from 'node:v8';
import { pageSteps } from './pageSteps';
import type { PageAnswer, PageWork } from './pageProcess';

const INPUT = 0;
/** ANSWER_PIPE of pageProcess.ts. */
const ANSWER_PIPE = 3;

function answer(message: PageAnswer): never {
  writeFileSync(ANSWER_PIPE, serialize(message));
  process.exit(0);
}

const { step, args } = deserialize(readFileSync(INPUT)) as PageWork;
const run = pageSteps[step] as (...args: unknown[]) => Promise<unknown>;
// No top-level await: the bundle hangs on it.
run(...args).then(
  (result) => answer({ result }),
  (error: unknown) => answer({ error: error instanceof Error ? error.message : String(error) }),
);
