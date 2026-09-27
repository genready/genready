import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Keeps customer-facing copy from selling features that do not exist.
 *
 * Team seats, AI bot analytics, citation tracking and competitive
 * benchmarking are on the roadmap but not built: there is no team or invite
 * entity, and shared/plans.ts grants none of those feature keys. A pricing
 * row or landing-page bullet promising them would be a false claim to a
 * paying customer, so this walks every client source file plus the
 * server-generated llms.txt and fails the build when one turns up.
 *
 * When one of these features ships, delete its pattern here in the same
 * change that grants its feature key.
 */

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const CLIENT_SRC = path.join(REPO_ROOT, 'client', 'src');
const EXTRA_FILES = [path.join(REPO_ROOT, 'server', 'routes', 'sitemap.ts')];

const UNBUILT_CLAIMS: { feature: string; pattern: RegExp }[] = [
  { feature: 'team seats', pattern: /\bseats?\b/i },
  { feature: 'team seats', pattern: /\bteam\s+(members?|accounts?|workspaces?)\b/i },
  {
    feature: 'team seats',
    pattern: /\binvit(e|es|ing)\s+(your\s+)?(team|teammates|colleagues|members|clients)\b/i,
  },
  {
    feature: 'citation tracking',
    pattern: /\bcitation\s+tracking\b|\btrack(s|ing)?\s+(your\s+|ai\s+)?citations\b/i,
  },
  {
    feature: 'competitive benchmarking',
    pattern:
      /\bcompetitive\s+benchmark|\bbenchmark(s|ed|ing)?\s+against\s+(your\s+)?competitors\b|\bcompetitor\s+(comparison|benchmark)/i,
  },
  {
    feature: 'AI bot analytics',
    pattern: /\b(ai\s+)?bot\s+analytics\b|\bcrawler\s+analytics\b|\bai\s+bot\s+(traffic|visits)\b/i,
  },
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('customer-facing copy', () => {
  it('does not promise features that are not built', () => {
    const hits: string[] = [];
    for (const file of [...walk(CLIENT_SRC), ...EXTRA_FILES]) {
      // Collapse whitespace so a phrase split across JSX lines still matches.
      const text = fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');
      for (const { feature, pattern } of UNBUILT_CLAIMS) {
        const match = text.match(pattern);
        if (match) hits.push(`${path.relative(REPO_ROOT, file)}: "${match[0]}" (${feature})`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('catches a claim split across JSX lines', () => {
    const text = 'Invite your\n      team to review reports'.replace(/\s+/g, ' ');
    expect(UNBUILT_CLAIMS.some(({ pattern }) => pattern.test(text))).toBe(true);
  });
});
