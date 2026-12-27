import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Only for tests: they read the source of the client to keep the design rules. */
const ROOT = join(__dirname);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    if (!/\.tsx?$/.test(name) || /\.test\.tsx?$/.test(name)) return [];
    return [path];
  });
}

export function readClientFile(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

interface Scope {
  /** Files that may match, relative to client/src. */
  allow?: readonly string[];
  /** Look only at these files. */
  only?: readonly string[];
}

/** Each source line that matches, as `file:line: text`. */
export function linesWith(pattern: RegExp, { allow = [], only }: Scope = {}): string[] {
  return sourceFiles(ROOT).flatMap((file) => {
    const name = relative(ROOT, file);
    if (allow.includes(name) || (only && !only.includes(name))) return [];
    return readFileSync(file, 'utf8')
      .split('\n')
      .flatMap((line, i) => (pattern.test(line) ? [`${name}:${i + 1}: ${line.trim()}`] : []));
  });
}
