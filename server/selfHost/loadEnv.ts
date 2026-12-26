/** For `tsx --import`: runs before the program. Only the scripts in package.json for a clone use it. */
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { loadEnvFile } from './envFile';

// A worker thread loads this file again, and has the values already.
if (isMainThread) loadEnvFile(process.env, path.resolve('.env'), console.error);
