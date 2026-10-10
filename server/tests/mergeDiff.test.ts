import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unifiedDiff, sha256 } from '../services/findings/mergeDiff';

const hunks = (d: string) => d.split('\n').slice(2).join('\n');

function gitHunks(a: string, b: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'mergediff-'));
  try {
    writeFileSync(join(dir, 'a'), a);
    writeFileSync(join(dir, 'b'), b);
    let out = '';
    try {
      execFileSync('git', ['diff', '--no-index', '--no-color', 'a', 'b'], { cwd: dir });
    } catch (e: any) {
      out = e.stdout.toString();
    }
    const lines = out.split('\n');
    // git appends the nearest preceding line to each @@ header; we do not.
    return lines
      .slice(lines.findIndex((l) => l.startsWith('@@')))
      .map((l) => l.replace(/^(@@ [^@]* @@).*$/, '$1'))
      .join('\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('unifiedDiff', () => {
  it('returns nothing for identical files', () => {
    expect(unifiedDiff('a\nb\n', 'a\nb\n', 'robots.txt')).toBe('');
    expect(unifiedDiff('', '', 'robots.txt')).toBe('');
  });
  it('shows one added line', () => {
    const d = unifiedDiff('a\nb\n', 'a\nb\nc\n', 'robots.txt');
    expect(d).toBe('--- robots.txt (now)\n+++ robots.txt (after)\n@@ -1,2 +1,3 @@\n a\n b\n+c\n');
  });
  it('shows a changed middle line with 3 lines of context', () => {
    const before = Array.from({ length: 11 }, (_, i) => `l${i + 1}`).join('\n') + '\n';
    const after = before.replace('l6', 'X');
    const d = unifiedDiff(before, after, 'robots.txt');
    expect(hunks(d)).toBe('@@ -3,7 +3,7 @@\n l3\n l4\n l5\n-l6\n+X\n l7\n l8\n l9\n');
  });
  it('handles an empty before', () => {
    const d = unifiedDiff('', 'a\nb\n', 'robots.txt');
    expect(hunks(d)).toBe('@@ -0,0 +1,2 @@\n+a\n+b\n');
  });
  it('treats CRLF like LF', () => {
    expect(unifiedDiff('a\r\nb\r\n', 'a\nb\n', 'robots.txt')).toBe('');
    expect(hunks(unifiedDiff('a\r\nb\r\n', 'a\r\nc\r\n', 'robots.txt'))).toBe(
      '@@ -1,2 +1,2 @@\n a\n-b\n+c\n',
    );
  });
  it('ignores a leading BOM', () => {
    expect(unifiedDiff('\uFEFFa\n', 'a\n', 'robots.txt')).toBe('');
    expect(hunks(unifiedDiff('\uFEFFa\n', 'a\nb\n', 'robots.txt'))).toBe(
      '@@ -1,1 +1,2 @@\n a\n+b\n',
    );
  });
  it('does not crash without a final newline', () => {
    expect(hunks(unifiedDiff('a\nb', 'a\nb\nc', 'robots.txt'))).toBe(
      '@@ -1,2 +1,3 @@\n a\n b\n+c\n',
    );
  });
  it('falls back to a whole-file replace for huge inputs', () => {
    const a = Array.from({ length: 1500 }, (_, i) => `a${i}`).join('\n');
    const b = Array.from({ length: 1500 }, (_, i) => `b${i}`).join('\n');
    const d = unifiedDiff(a, b, 'robots.txt');
    expect(d).toContain('@@ -1,1500 +1,1500 @@');
  });
  it('matches git diff for the hunks', () => {
    const cases: Array<[string, string]> = [
      ['a\nb\nc\n', 'a\nX\nc\n'],
      ['', 'a\nb\n'],
      ['a\nb\n', ''],
      [
        Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n') + '\n',
        Array.from({ length: 30 }, (_, i) => (i === 3 || i === 25 ? 'Z' : `l${i}`)).join('\n') +
          '\n',
      ],
      [
        'User-agent: *\nDisallow: /wp-admin/\n',
        'User-agent: *\nContent-Signal: ai-train=no\nDisallow: /wp-admin/\n',
      ],
    ];
    for (const [a, b] of cases) {
      expect(hunks(unifiedDiff(a, b, 'robots.txt'))).toBe(gitHunks(a, b));
    }
  });
});

describe('sha256', () => {
  it('hashes text', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });
});
