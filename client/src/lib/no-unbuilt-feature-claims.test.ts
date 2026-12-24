import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * Keeps customer-facing copy from selling features that do not exist.
 *
 * Citation tracking and competitive benchmarking are on the roadmap but not
 * built. AI bot analytics is built but not for sale: its own section shows only
 * for a plan that has the feature key (lib/ai-bots.ts), and no other copy may
 * promise it yet. Client logins arrive in phase 3e PR 3: team seats are built, so only
 * the client part of the old invite pattern stays until then. A pricing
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

/** `gatedFile` holds the copy of the feature itself, which no customer sees before the sale. */
const UNBUILT_CLAIMS: { feature: string; pattern: RegExp; gatedFile?: string }[] = [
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
    gatedFile: path.join(CLIENT_SRC, 'lib', 'ai-bots.ts'),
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
      for (const { feature, pattern, gatedFile } of UNBUILT_CLAIMS) {
        if (file === gatedFile) continue;
        const match = text.match(pattern);
        if (match) hits.push(`${path.relative(REPO_ROOT, file)}: "${match[0]}" (${feature})`);
      }
    }
    expect(hits).toEqual([]);
  });

  // Client logins and team seats are live since phase 3e, so the copy may name them.
  it('lets client login and team seat claims pass', () => {
    const claims = (text: string) =>
      UNBUILT_CLAIMS.some(({ pattern }) => pattern.test(text.replace(/\s+/g, ' ')));
    expect(claims('Invite your\n      clients to see their reports')).toBe(false);
    expect(claims('Invite your team to review reports')).toBe(false);
    expect(claims('Bot analytics for every site')).toBe(true);
  });

  it('catches a claim split across JSX lines', () => {
    const text = 'Track your\n      citations in one place'.replace(/\s+/g, ' ');
    expect(UNBUILT_CLAIMS.some(({ pattern }) => pattern.test(text))).toBe(true);
  });
});
