import { describe, it, expect } from 'vitest';
import {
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
});
