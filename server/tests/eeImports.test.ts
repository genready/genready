import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The static half of the cloro condition: no code under server/ee/ can reach a
 * paid AI-visibility vendor call, a snapshot, a setup, a queue or a Listen
 * collect. The client portal is read-only. The runtime half is
 * agencyCloro.db.test.ts.
 */
const EE_DIR = join(__dirname, '..', 'ee');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Every module specifier of an import, an export-from, a dynamic import or a require. */
function specifiers(source: string): string[] {
  const found: string[] = [];
  const patterns = [
    /(?:import|export)\s[^;]*?\sfrom\s*['"]([^'"]+)['"]/g,
    /import\s*['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) found.push(match[1]);
  }
  return found;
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

  it('takes only getGapList and getBrief from services/aiGaps/briefs', () => {
    const bad: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(
        /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]*aiGaps\/briefs)['"]/g,
      )) {
        const names = match[1]
          .split(',')
          .map(
            (n) =>
              n
                .trim()
                .replace(/^type\s+/, '')
                .split(/\s+as\s+/)[0],
          )
          .filter(Boolean);
        for (const name of names) {
          if (name !== 'getGapList' && name !== 'getBrief') {
            bad.push(`${relative(EE_DIR, file)} imports ${name}`);
          }
        }
      }
      // A namespace, default or bare import of briefs would reach every export.
      for (const spec of specifiers(source)) {
        if (!/aiGaps\/briefs$/.test(spec)) continue;
        const named = new RegExp(
          `import\\s+(?:type\\s+)?\\{[^}]*\\}\\s*from\\s*['"]${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}['"]`,
        );
        if (!named.test(source)) bad.push(`${relative(EE_DIR, file)} imports all of ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('sees a forbidden import when there is one (the scanner works)', () => {
    const sample = `import { requestSnapshot } from '../../services/aiTracking/snapshot';
const v = await import('../services/aiTracking/vendors/cloro');`;
    const hits = specifiers(sample).filter((s) => FORBIDDEN.some((re) => re.test(bare(s))));
    expect(hits).toHaveLength(2);
  });
});
