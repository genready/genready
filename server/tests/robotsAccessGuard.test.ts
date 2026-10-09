import { describe, it, expect } from 'vitest';
import {
  RobotsGuardTooLargeError,
  nonAiAccessChanges,
  NON_AI_AGENTS,
  probePaths,
} from '../services/findings/robotsAccessGuard';
import { AI_CRAWLERS } from '../services/findings/artifacts';

const O = 'https://example.com';

describe('robots access guard', () => {
  it('lists no AI crawler as non-AI', () => {
    for (const bot of AI_CRAWLERS) expect(NON_AI_AGENTS).not.toContain(bot);
  });
  it('accepts a change that only opens an AI crawler', () => {
    const before = 'User-agent: *\nDisallow: /private/\n';
    const after = 'User-agent: GPTBot\nAllow: /\n\nUser-agent: *\nDisallow: /private/\n';
    expect(nonAiAccessChanges(before, after, O)).toEqual([]);
  });
  it('catches a change that opens Googlebot', () => {
    const before = 'User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /\n';
    const after = 'User-agent: GPTBot\nAllow: /\n\nUser-agent: Googlebot\nAllow: /\n';
    const changes = nonAiAccessChanges(before, after, O);
    expect(changes.some((c) => c.agent === 'Googlebot' && c.after === true)).toBe(true);
  });
  it('survives a signal between user-agent lines', () => {
    // robotsEval merges these groups and robots-parser splits them, so the
    // guard compares each parser with itself, before and after.
    const before =
      'User-agent: GPTBot\nContent-Signal: ai-train=no\nUser-agent: Googlebot\nDisallow: /x/\n';
    expect(nonAiAccessChanges(before, before, O)).toEqual([]);
  });
  it('probes every rule path from both files', () => {
    const paths = probePaths('User-agent: *\nDisallow: /a/*.pdf$\n', 'User-agent: *\nAllow: /b\n');
    expect(paths).toEqual(expect.arrayContaining(['/', '/a/x.pdf', '/b']));
  });
  it('probes a rule path with a space or non-ASCII character in both forms', () => {
    const paths = probePaths('User-agent: *\nDisallow: /my docs/\nDisallow: /café\n', '');
    expect(paths).toEqual(
      expect.arrayContaining(['/my docs/', '/my%20docs/', '/café', '/caf%C3%A9']),
    );
  });
  it('catches a change to a path with a space or non-ASCII character in robots-parser', () => {
    const before = 'User-agent: Googlebot\nDisallow: /my docs/\nDisallow: /café\n';
    const after = 'User-agent: Googlebot\nAllow: /\n';
    const changes = nonAiAccessChanges(before, after, O);
    expect(changes.some((c) => c.parser === 'robots-parser' && c.path.startsWith('/caf'))).toBe(
      true,
    );
    expect(changes.some((c) => c.parser === 'robots-parser' && c.path.startsWith('/my'))).toBe(
      true,
    );
  });
  it('never lets robots-parser skip a probe on an invalid or foreign URL', () => {
    const rules = 'User-agent: *\nDisallow: //evil.example/\nDisallow: /a b?c\n';
    expect(nonAiAccessChanges(rules, rules, O)).toEqual([]);
    expect(nonAiAccessChanges(rules, 'User-agent: *\nAllow: /\n', O).length).toBeGreaterThan(0);
  });

  describe('fix round 1', () => {
    const both = (c: { parser: string }[]) => ({
      eval: c.some((x) => x.parser === 'robotsEval'),
      npm: c.some((x) => x.parser === 'robots-parser'),
    });
    it('C1: probes rule values that do not start with a slash', () => {
      const c = nonAiAccessChanges(
        'User-agent: Googlebot\nDisallow: *.pdf\n',
        'User-agent: Googlebot\nAllow: /\n',
        O,
      );
      expect(both(c)).toEqual({ eval: true, npm: true });
    });
    it('C2: watches a named non-AI crawler outside the fixed list', () => {
      const c = nonAiAccessChanges(
        'User-agent: GPTBot\nUser-agent: msnbot\nDisallow: /\n',
        'User-agent: GPTBot\nAllow: /\n\nUser-agent: msnbot\nAllow: /\n',
        O,
      );
      expect(c.some((x) => x.agent.toLowerCase() === 'msnbot')).toBe(true);
      expect(both(c)).toEqual({ eval: true, npm: true });
    });
    it('C3: refuses a huge file fast with a typed error', () => {
      const rules = Array.from(
        { length: 2000 },
        (_, i) => `Disallow: /section-${i}/*/page-${i}.html`,
      );
      const big = `User-agent: *\n${rules.join('\n')}\n`;
      const t = Date.now();
      expect(() => nonAiAccessChanges(big, big, O)).toThrow(RobotsGuardTooLargeError);
      expect(Date.now() - t).toBeLessThan(2000);
    });
    it('I1: probes the encodeURI form that robots-parser stores for brackets', () => {
      const c = nonAiAccessChanges(
        'User-agent: Googlebot\nFoo: bar\nUser-agent: GPTBot\nDisallow: /a[1]\n',
        'User-agent: Googlebot\nUser-agent: GPTBot\nDisallow: /a[1]\n',
        O,
      );
      expect(c.some((x) => x.parser === 'robots-parser' && x.agent === 'Googlebot')).toBe(true);
    });
    it('I2: a literal x in a rule does not hide a wildcard change', () => {
      const c = nonAiAccessChanges(
        'User-agent: Googlebot\nDisallow: /\nDisallow: /x.html*\n',
        'User-agent: Googlebot\nDisallow: /\nDisallow: /x.html*\nAllow: /*.html\n',
        O,
      );
      expect(both(c)).toEqual({ eval: true, npm: true });
    });
    it('M1: rejects an origin that is not scheme + host', () => {
      for (const bad of ['https://example.com/', 'example.com', 'https://example.com/blog']) {
        expect(() => nonAiAccessChanges('', '', bad)).toThrow();
      }
    });
  });
});
