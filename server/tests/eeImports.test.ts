import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The static half of the cloro condition: no file under server/ee/ imports a
 * module that starts a paid AI-visibility vendor call, a snapshot, a setup, a
 * queue or a Listen collect, and each statement that names the briefs module
 * takes getGapList or getBrief by name and nothing else. It checks the direct
 * imports of server/ee only: it does not follow the imports of the modules
 * that it allows. The runtime half is agencyCloro.db.test.ts, which runs every
 * portal route on stored results and counts the calls.
 */
const EE_DIR = join(__dirname, '..', 'ee');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** One import, export-from, dynamic import or require: the statement text and its module specifier. */
interface Statement {
  text: string;
  spec: string;
}

const STATEMENT_PATTERNS = [
  /(?:import|export)\s[^;]*?\sfrom\s*['"]([^'"]+)['"]/g,
  /import\s*['"]([^'"]+)['"]/g,
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

function statements(source: string): Statement[] {
  return STATEMENT_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((m) => ({ text: m[0], spec: m[1] })),
  );
}

/** Every module specifier of an import, an export-from, a dynamic import or a require. */
function specifiers(source: string): string[] {
  return statements(source).map((s) => s.spec);
}

const BRIEFS_ALLOWED = new Set(['getGapList', 'getBrief']);
const NAMED_IMPORT = /^import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"][^'"]+['"]$/;

/**
 * Each statement that names the briefs module, on its own: only a named
 * import of getGapList or getBrief passes. A namespace, default, bare,
 * dynamic or require import, and any export-from, would reach other exports.
 */
function briefsProblems(source: string): string[] {
  const bad: string[] = [];
  for (const { text, spec } of statements(source)) {
    if (!/aiGaps\/briefs$/.test(spec)) continue;
    const named = NAMED_IMPORT.exec(text.trim());
    if (!named) {
      bad.push(`not a named import: ${text.replace(/\s+/g, ' ')}`);
      continue;
    }
    const names = named[1]
      .split(',')
      .map(
        (n) =>
          n
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)[0],
      )
      .filter(Boolean);
    if (names.length === 0) bad.push(`imports nothing by name: ${text.replace(/\s+/g, ' ')}`);
    for (const name of names) if (!BRIEFS_ALLOWED.has(name)) bad.push(`imports ${name}`);
  }
  return bad;
}

/** The specifier without ./ and ../ steps, so '../services/x' and '../../services/x' read the same. */
const bare = (spec: string): string => spec.replace(/^(\.{1,2}\/)+/, '').replace(/\.(ts|js)$/, '');

const FORBIDDEN: RegExp[] = [
  /^services\/aiTracking\/snapshot$/,
  /^services\/aiTracking\/vendors(\/|$)/,
  /^services\/aiTracking\/countries$/,
  /^services\/aiTracking\/draft$/,
  /^services\/aiTracking\/profile$/,
  /^services\/aiTracking\/queue$/,
  /^services\/aiTracking\/setupInputs$/,
  /^jobs\/aiTracking(\/|$)/,
  /^services\/listen(\/|$)/,
  /^routes\/aiVisibility$/,
];

const files = sourceFiles(EE_DIR);

describe('server/ee imports (the cloro condition)', () => {
  it('finds the files of server/ee', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('imports nothing that can start a vendor call, a snapshot, a setup, a queue or a job', () => {
    const bad = files.flatMap((file) =>
      specifiers(readFileSync(file, 'utf8'))
        .filter((spec) => FORBIDDEN.some((re) => re.test(bare(spec))))
        .map((spec) => `${relative(EE_DIR, file)} imports ${spec}`),
    );
    expect(bad).toEqual([]);
  });

  it('takes only getGapList and getBrief from services/aiGaps/briefs, in every statement', () => {
    const bad = files.flatMap((file) =>
      briefsProblems(readFileSync(file, 'utf8')).map((p) => `${relative(EE_DIR, file)}: ${p}`),
    );
    expect(bad).toEqual([]);
  });

  it('checks each statement of the briefs module on its own (the scanner works)', () => {
    const ok = `import { getBrief, getGapList } from '../services/aiGaps/briefs';`;
    expect(briefsProblems(ok)).toEqual([]);
    expect(briefsProblems(`import type { getBrief as gb } from '../aiGaps/briefs';`)).toEqual([]);
    const planted = [
      `import * as briefs from '../services/aiGaps/briefs';`,
      `import briefs from '../services/aiGaps/briefs';`,
      `import briefs, { getBrief } from '../services/aiGaps/briefs';`,
      `export { listBriefs } from '../services/aiGaps/briefs';`,
      `export { getBrief } from '../services/aiGaps/briefs';`,
      `export * from '../services/aiGaps/briefs';`,
      `import '../services/aiGaps/briefs';`,
      `const b = await import('../services/aiGaps/briefs');`,
      `const b = require('../services/aiGaps/briefs');`,
      `import { createBrief } from '../services/aiGaps/briefs';`,
      `import {} from '../services/aiGaps/briefs';`,
    ];
    for (const line of planted) {
      // Next to a good import, so one good statement cannot hide a bad one.
      expect(briefsProblems(`${ok}\n${line}`).length, line).toBeGreaterThan(0);
    }
  });

  it('sees a forbidden import when there is one (the scanner works)', () => {
    const sample = `import { requestSnapshot } from '../../services/aiTracking/snapshot';
const v = await import('../services/aiTracking/vendors/cloro');`;
    const hits = specifiers(sample).filter((s) => FORBIDDEN.some((re) => re.test(bare(s))));
    expect(hits).toHaveLength(2);
  });
});
