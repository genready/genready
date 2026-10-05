import { describe, it, expect } from 'vitest';
import {
  analyzeAiUsagePreferences,
  compactForStorage,
  effectiveSignal,
} from '../services/siteChecks/aiUsagePreferences';
import { CLOUDFLARE_ROBOTS } from './fixtures/cloudflareRobots';

const codes = (txt: string) => analyzeAiUsagePreferences(txt).issues.map((i) => i.code);
const find = (txt: string, code: string) =>
  analyzeAiUsagePreferences(txt).issues.find((i) => i.code === code);

describe('detection', () => {
  it('reads a Content-Signal line in the * group', () => {
    const txt = 'User-agent: *\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nAllow: /\n';
    const prefs = analyzeAiUsagePreferences(txt);
    expect(prefs.detected).toBe(true);
    expect(prefs.groups[0].signals[0]).toMatchObject({
      line: 2,
      syntax: 'content-signal',
      values: { search: 'yes', 'ai-input': 'yes', 'ai-train': 'no' },
    });
    expect(prefs.issues).toEqual([]);
  });

  it('reads field names and values in any case', () => {
    const prefs = analyzeAiUsagePreferences('User-agent: *\ncontent-SIGNAL: AI-Train=No\n');
    expect(effectiveSignal(prefs, '*')).toEqual({ 'ai-train': 'no' });
  });

  it('maps Content-Usage to the same keys', () => {
    const prefs = analyzeAiUsagePreferences('User-agent: *\nContent-Usage: train-ai=n, ai-use=y\n');
    expect(prefs.detected).toBe(true);
    expect(effectiveSignal(prefs, '*')).toEqual({ 'ai-train': 'no', 'ai-input': 'yes' });
  });

  it('keeps a path-scoped Content-Usage line out of the site-wide signal', () => {
    const prefs = analyzeAiUsagePreferences('User-agent: *\nContent-Usage: /blog/ train-ai=y\n');
    expect(prefs.detected).toBe(true);
    expect(prefs.groups[0].signals[0].path).toBe('/blog/');
    expect(effectiveSignal(prefs, '*')).toEqual({});
  });

  it('reports a missing preference', () => {
    expect(codes('')).toEqual(['missing']);
    expect(codes('User-agent: *\nDisallow:\n')).toEqual(['missing']);
    expect(analyzeAiUsagePreferences('').detected).toBe(false);
  });

  it('marks a group that blocks everything', () => {
    const prefs = analyzeAiUsagePreferences('User-agent: GPTBot\nDisallow: /\n');
    expect(prefs.groups[0].fullyDisallowed).toBe(true);
  });
});

describe('lint', () => {
  it('flags a signal between User-agent lines, where parsers disagree', () => {
    const txt =
      'User-agent: GPTBot\nContent-Signal: ai-train=no\nUser-agent: Googlebot\nDisallow: /private\n';
    expect(find(txt, 'between_agents')).toEqual({
      code: 'between_agents',
      severity: 'error',
      line: 2,
    });
  });

  it('does not flag a signal after a rule', () => {
    const txt =
      'User-agent: GPTBot\nDisallow: /x\nContent-Signal: ai-train=no\nUser-agent: Googlebot\nDisallow: /p\n';
    expect(codes(txt)).not.toContain('between_agents');
  });

  it('flags a signal before the first group', () => {
    const txt = 'Content-Signal: ai-train=no\nUser-agent: *\nAllow: /\n';
    expect(find(txt, 'outside_group')).toMatchObject({ severity: 'error', line: 1 });
    expect(codes(txt)).toContain('missing');
  });

  it('flags a misspelled field name', () => {
    const txt = 'User-agent: *\nContent-Signals: ai-train=no\n';
    expect(find(txt, 'bad_field_name')).toMatchObject({ severity: 'error', line: 2 });
  });

  it('flags a value that is not yes or no, and keeps the valid keys', () => {
    const txt = 'User-agent: *\nContent-Signal: ai-train=maybe, search=yes\n';
    expect(find(txt, 'bad_value')).toMatchObject({ severity: 'error', line: 2 });
    expect(analyzeAiUsagePreferences(txt).detected).toBe(true);
  });

  it('flags different values for the same crawlers', () => {
    const txt =
      'User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n\nUser-agent: *\nContent-Signal: ai-train=yes\n';
    expect(find(txt, 'conflict')).toMatchObject({ severity: 'error', line: 6 });
  });

  it('flags IETF names inside a Content-Signal line', () => {
    const txt = 'User-agent: *\nContent-Signal: train-ai=no, search=yes\n';
    expect(find(txt, 'ietf_name_in_content_signal')).toMatchObject({ severity: 'warn', line: 2 });
  });

  it('flags an AI crawler group that does not get the * signal', () => {
    const txt =
      'User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n';
    expect(find(txt, 'group_trap')).toEqual({
      code: 'group_trap',
      severity: 'warn',
      bots: ['GPTBot'],
    });
  });

  it('does not flag an AI crawler that is blocked everywhere', () => {
    const txt =
      'User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n';
    expect(codes(txt)).not.toContain('group_trap');
  });

  it('flags ai-input=yes while a crawler that fetches for AI answers is blocked', () => {
    const txt =
      'User-agent: *\nContent-Signal: ai-input=yes\nAllow: /\n\nUser-agent: PerplexityBot\nDisallow: /\n';
    expect(find(txt, 'input_vs_block')).toMatchObject({ bots: ['PerplexityBot'] });
  });

  it('reads the Cloudflare managed block without an error', () => {
    const prefs = analyzeAiUsagePreferences(CLOUDFLARE_ROBOTS);
    expect(prefs.cloudflareManaged).toBe(true);
    expect(prefs.detected).toBe(true);
    expect(prefs.issues.map((i) => i.code)).toEqual(['cloudflare_managed', 'unknown_key']);
    expect(prefs.issues.every((i) => i.severity === 'info')).toBe(true);
  });

  it('puts errors before warnings and information', () => {
    const txt = 'User-agent: *\nContent-Signal: train-ai=no, use=x\nContent-Signals: ai-train=no\n';
    expect(analyzeAiUsagePreferences(txt).issues.map((i) => i.severity)).toEqual([
      'error',
      'warn',
      'warn',
      'info',
    ]);
  });
});

describe('effectiveSignal', () => {
  it("uses the crawler's own group before *", () => {
    const prefs = analyzeAiUsagePreferences(
      'User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n\nUser-agent: GPTBot\nContent-Signal: ai-train=yes\nAllow: /\n',
    );
    expect(effectiveSignal(prefs, 'GPTBot')).toEqual({ 'ai-train': 'yes' });
    expect(effectiveSignal(prefs, 'ClaudeBot')).toEqual({ 'ai-train': 'no' });
  });
});

describe('a signal that misses the * group', () => {
  // From www.cloudflare.com/robots.txt (2026-10-05): a site-wide line at the
  // end of the file, which RFC 9309 grouping gives to the last group only.
  const txt =
    'User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: Cohere-ai\nAllow: /\n\n# Content Signals\nContent-Signal: ai-train=yes, search=yes, ai-input=yes\n';

  it('flags it with the line and the crawlers it does reach', () => {
    expect(find(txt, 'star_missing')).toEqual({
      code: 'star_missing',
      severity: 'warn',
      line: 11,
      bots: ['cohere-ai'],
    });
  });

  it('does not flag a file whose * group declares', () => {
    expect(codes('User-agent: *\nContent-Signal: ai-train=no\n')).not.toContain('star_missing');
  });
});

describe('review fixes', () => {
  it('reads a file with lone CR line endings', () => {
    const prefs = analyzeAiUsagePreferences(
      'User-agent: *\rContent-Signal: search=yes, ai-input=yes, ai-train=no\rDisallow: /admin\r',
    );
    expect(prefs.detected).toBe(true);
    expect(prefs.issues).toEqual([]);
  });

  it('reads a 500 KiB file of signal lines in linear time', () => {
    const txt = `User-agent: *\n${'Content-Signal:a=b\n'.repeat(27000)}`;
    const start = Date.now();
    analyzeAiUsagePreferences(txt);
    expect(Date.now() - start).toBeLessThan(400);
  });

  it('reads thousands of groups in linear time', () => {
    const txt = Array.from(
      { length: 7600 },
      (_, i) => `User-agent: Bot${i}\nContent-Signal: ai-train=no\nDisallow: /x${i}\n`,
    ).join('\n');
    const start = Date.now();
    analyzeAiUsagePreferences(txt);
    expect(Date.now() - start).toBeLessThan(250);
  });

  it('does not ask to copy a line that belongs to one crawler', () => {
    const txt =
      'User-agent: *\nDisallow: /admin\n\nUser-agent: CCBot\nContent-Signal: search=no, ai-input=no, ai-train=no\nDisallow: /\n';
    expect(codes(txt)).not.toContain('star_missing');
  });

  it('does not warn when the * group blocks everything', () => {
    const txt =
      'User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n\nContent-Signal: search=yes\n';
    expect(codes(txt)).not.toContain('star_missing');
  });
});

describe('compactForStorage', () => {
  it('caps the site text kept per group and per issue', () => {
    const agents = Array.from({ length: 50 }, (_, i) => `User-agent: Bot${i}`).join('\n');
    const txt = `${agents}\nAllow: /\n\nContent-Signal: ai-train=yes, ${Array.from({ length: 40 }, (_, i) => `k${i}=v`).join(', ')}\n`;
    const stored = compactForStorage(analyzeAiUsagePreferences(txt));
    expect(stored.groups[0].agents.length).toBeLessThanOrEqual(20);
    expect(stored.groups[0].signals[0].unknownKeys.length).toBeLessThanOrEqual(10);
    expect(stored.issues.find((i) => i.code === 'star_missing')!.bots!.length).toBeLessThanOrEqual(
      10,
    );
  });
});
