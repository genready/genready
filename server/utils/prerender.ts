import { spawn } from 'node:child_process';
import path from 'node:path';
import { addPrerenderedPage, removePrerenderedPage } from '../prerenderedPages';

/** One after the other: each run of the script uses the same port. */
let queue: Promise<void> = Promise.resolve();

/** Run scripts/prerender.cjs for one page. True when it wrote the file. */
function runScript(urlPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const script = path.resolve(process.cwd(), 'scripts/prerender.cjs');
    const child = spawn('node', [script, '--page', urlPath], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    let output = '';
    child.stdout?.on('data', (data) => (output += data.toString()));
    child.stderr?.on('data', (data) => (output += data.toString()));
    child.on('error', (error) => {
      console.error(`[prerender] ${urlPath} did not start:`, error);
      resolve(false);
    });
    child.on('close', (code) => {
      if (code !== 0) {
        console.error(`[prerender] ${urlPath} failed (code ${code}): ${output.slice(-300)}`);
      }
      resolve(code === 0);
    });
    child.unref();
  });
}

/** Render one page in the background, and serve the new file from then on. */
export function prerenderPage(urlPath: string): void {
  queue = queue.then(async () => {
    if (await runScript(urlPath)) addPrerenderedPage(urlPath);
  });
}

/** Serve the file of this page no longer, also when a render in the queue still writes it. */
export function dropPrerenderedPage(urlPath: string): void {
  removePrerenderedPage(urlPath);
  queue = queue.then(() => removePrerenderedPage(urlPath));
}
