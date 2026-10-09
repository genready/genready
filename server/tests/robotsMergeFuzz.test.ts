import { describe, it, expect } from 'vitest';
import { generateRobotsTxt } from '../services/findings/artifacts';
import {
  nonAiAccessChanges,
  RobotsGuardTooLargeError,
} from '../services/findings/robotsAccessGuard';
import { DEFAULT_CONTENT_SIGNAL } from '@shared/aiUsagePreferences';

const AGENTS = ['*', 'Googlebot', 'GPTBot', 'ClaudeBot', 'Bingbot', 'PerplexityBot'];
const RULES = [
  'Disallow: /',
  'Disallow: /private/',
  'Allow: /',
  'Allow: /blog/',
  'Disallow: /*.pdf$',
  'Disallow:',
];
const EXTRAS = [
  '',
  'Sitemap: https://example.com/sitemap.xml',
  'Crawl-delay: 5',
  'Content-Signal: ai-train=no',
  '# note',
];

/** mulberry32: deterministic and exact in 32-bit integer math. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('robots merge fuzz', () => {
  it('never changes non-AI access in either parser across 500 random files', () => {
    const r = rng(42);
    const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
    const CASES = 500;
    let skipped = 0;
    for (let i = 0; i < CASES; i++) {
      const lines: string[] = [];
      const groups = 1 + Math.floor(r() * 4);
      for (let g = 0; g < groups; g++) {
        const agents = 1 + Math.floor(r() * 2);
        for (let a = 0; a < agents; a++) lines.push(`User-agent: ${pick(AGENTS)}`);
        if (r() < 0.3) lines.push(pick(EXTRAS));
        const rules = 1 + Math.floor(r() * 3);
        for (let k = 0; k < rules; k++) lines.push(pick(RULES));
        if (r() < 0.5) lines.push('');
      }
      const before = lines.join('\n');
      for (const contentSignal of [DEFAULT_CONTENT_SIGNAL, undefined]) {
        const after = generateRobotsTxt({
          current: before,
          sitemapUrl: 'https://example.com/sitemap.xml',
          contentSignal,
        }).content;
        try {
          expect(nonAiAccessChanges(before, after, 'https://example.com'), before).toEqual([]);
        } catch (error) {
          if (error instanceof RobotsGuardTooLargeError) skipped++;
          else throw error;
        }
      }
    }
    expect(skipped).toBeLessThan(CASES * 2 * 0.05);
  });
});
