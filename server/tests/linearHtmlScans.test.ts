import { describe, it, expect, vi } from 'vitest';

vi.mock('../db', () => ({ db: {} }));
import { computeContentHash } from '../workers/analysis/contentHash';
import { detectSpaShell } from '../services/spaDetection';
import { hasNofollowMetaRobots } from '../services/spiderCrawler';
import { checkMeta } from '../services/domainService';

// Security audit run-3: page HTML from a scanned or verified site is
// attacker-controlled. These shapes made the regexes in these helpers
// quadratic on the single shared event loop.
const BUDGET_MS = 500;
const N = 200_000;
const hostile = [
  '<script'.repeat(N / 4),
  '<!--'.repeat(N / 4),
  '<style'.repeat(N / 4),
  '<div id="root"'.repeat(N / 14),
  `<div${' id="root"'.repeat(N / 10)}`,
  '<a '.repeat(N / 3),
  '<meta name="robots"'.repeat(N / 20),
  `<meta${' name="robots"'.repeat(N / 14)}`,
  '<meta '.repeat(N / 6),
  `<meta${' name="genready-site-verification"'.repeat(N / 36)}`,
  // Batch 2: attribute names that never end ('data-a-data-a-...').
  'data-a-'.repeat(N / 7),
  ' data-session-'.repeat(N / 14),
  `<p data-${'a'.repeat(N)}`,
];

const timed = async (fn: () => unknown): Promise<number> => {
  const start = performance.now();
  await fn();
  return performance.now() - start;
};

describe('scan helpers are linear on hostile pages', () => {
  it.each(hostile.map((h) => [h.slice(0, 10), h]))('%s...', async (_label, html) => {
    expect(await timed(() => computeContentHash(html))).toBeLessThan(BUDGET_MS);
    expect(await timed(() => detectSpaShell(html))).toBeLessThan(BUDGET_MS);
    expect(await timed(() => hasNofollowMetaRobots(html))).toBeLessThan(BUDGET_MS);
    expect(await timed(() => checkMeta('a.test', 'tok', async () => html))).toBeLessThan(BUDGET_MS);
  });
});

describe('the same answers on normal markup', () => {
  it('finds the verification tag and its token', async () => {
    const ok = await checkMeta(
      'a.test',
      'tok',
      async () => '<head><meta content="tok" name="genready-site-verification"></head>',
    );
    expect(ok.ok).toBe(true);
    const other = await checkMeta(
      'a.test',
      'tok',
      async () => "<meta name='genready-site-verification' content='nope'>",
    );
    expect(other.ok).toBe(false);
    expect(other.detail).toContain('different token');
  });

  it('reads meta robots nofollow', () => {
    expect(hasNofollowMetaRobots('<meta name="robots" content="noindex, nofollow">')).toBe(true);
    expect(hasNofollowMetaRobots('<meta name="robots" content="index">')).toBe(false);
  });

  it('detects an empty root shell', () => {
    expect(detectSpaShell('<body><div id="root"></div></body>').likelySpa).toBe(true);
    expect(detectSpaShell('<div class="x" id="__next" data-a="b">').likelySpa).toBe(true);
    expect(detectSpaShell('<div id="root"><p>text</p></div>').likelySpa).toBe(false);
    expect(
      detectSpaShell('<div id="root"></div><a href="/1">1</a><a href="/2">2</a><a href="/3">3</a>')
        .likelySpa,
    ).toBe(false);
  });

  it('keeps JSON-LD in the content hash and ignores other scripts and comments', () => {
    const base = '<p>x</p><script type="application/ld+json">{"b":1,"a":2}</script>';
    expect(computeContentHash(base + '<script>var n=1</script><!-- c -->')).toBe(
      computeContentHash(base + '<script>var n=2</script><!-- d -->'),
    );
    expect(computeContentHash(base)).not.toBe(
      computeContentHash('<p>x</p><script type="application/ld+json">{"a":3}</script>'),
    );
  });
});
