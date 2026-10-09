import { describe, it, expect } from 'vitest';
import {
  MAX_FILE_CHARS,
  MAX_LINES,
  MAX_RULE_LINES,
  MAX_VALUE_CHARS,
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

  describe('fix round 2: hard caps', () => {
    const refused = (a: string, b: string) => {
      const t = Date.now();
      expect(() => nonAiAccessChanges(a, b, O)).toThrow(RobotsGuardTooLargeError);
      expect(Date.now() - t).toBeLessThan(1000);
    };
    const ok = 'User-agent: *\nDisallow: /p/\n';
    it('refuses a file over the size cap', () => {
      refused(ok, `User-agent: *\nDisallow: /${'a'.repeat(MAX_FILE_CHARS)}\n`);
    });
    it('refuses one very long starred rule (3,000 and 8,000 chars)', () => {
      for (const n of [3000, 8000])
        refused(ok, `User-agent: *\nDisallow: /${'a*'.repeat(n / 2)}\n`);
    });
    it('refuses a rule value over the value cap, plain or starred', () => {
      refused(ok, `User-agent: *\nDisallow: /${'a'.repeat(MAX_VALUE_CHARS + 1)}\n`);
      refused(`User-agent: *\nAllow: /${'a*'.repeat(400)}\n`, ok);
    });
    it('refuses 26,000 repeated user-agent lines', () => {
      refused(ok, `${'User-agent: GPTBot\n'.repeat(26000)}Disallow: /\n`);
    });
    it('refuses 10,000 repeated Googlebot user-agent lines', () => {
      refused(ok, `${'User-agent: Googlebot\n'.repeat(10000)}Disallow: /a\nDisallow: /b\n`);
    });
    it('refuses 30 long starred rules and 100 repeated user-agent lines with a long rule', () => {
      const long = (i: number) => `Disallow: /${i}${'a*'.repeat(240)}`;
      refused(ok, `User-agent: *\n${Array.from({ length: 30 }, (_, i) => long(i)).join('\n')}\n`);
      refused(ok, `${'User-agent: Googlebot\n'.repeat(100)}Disallow: /${'a*'.repeat(250)}\n`);
    });
    it('refuses more than the rule-line cap, in every shape that ran slow', () => {
      const tok = (i: number) => i.toString(36);
      const n = MAX_RULE_LINES + 1;
      const rules = (f: (i: number) => string, head = 'User-agent: *\n') =>
        head + Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n';
      refused(
        ok,
        rules((i) => `Disallow: /${tok(i)}`),
      );
      refused(
        ok,
        rules((i) => `Disallow: ${tok(i)}`),
      );
      refused(
        ok,
        rules((i) => `Allow: /x${tok(i)}`),
      );
      refused(
        ok,
        rules((i) => `Disallow: /${tok(i)}`, 'User-agent: *\n'.repeat(60)),
      );
      const longAgents = Array.from(
        { length: 60 },
        (_, i) => `User-agent: ${i}${'a'.repeat(990)}\nDisallow:\n`,
      );
      refused(
        ok,
        rules((i) => `Disallow: /${tok(i)}`, longAgents.join('')),
      );
    });
    it('keeps a 200-rule file inside the work budget', () => {
      const body = Array.from({ length: MAX_RULE_LINES }, (_, i) => `Disallow: /s${i}/page${i}`);
      expect(() => nonAiAccessChanges(ok, `User-agent: *\n${body.join('\n')}\n`, O)).not.toThrow();
    });
    it('does not count the empty element after a final newline as a line', () => {
      const text = `${'# c\n'.repeat(MAX_LINES - 1)}User-agent: *\n`;
      expect(text.split('\n')).toHaveLength(MAX_LINES + 1);
      expect(nonAiAccessChanges(text, text, O)).toEqual([]);
      expect(() => nonAiAccessChanges(`${text}# one more\n`, text, O)).toThrow(
        RobotsGuardTooLargeError,
      );
    });
    it('gives a typed error for a lone surrogate in a rule', () => {
      refused(ok, 'User-agent: *\nDisallow: /a\uD800\n');
    });
    it('refuses too many lines', () => {
      refused(ok, `User-agent: *\n${'Disallow: /a\n'.repeat(MAX_LINES)}`);
    });
    it('refuses user-agent tokens that robots-parser cannot handle', () => {
      for (const bad of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']) {
        refused(ok, `User-agent: ${bad}\nDisallow: /\n`);
      }
    });
    it('still passes a realistic WordPress + Yoast robots.txt fast', () => {
      const wp = [
        'User-agent: *',
        'Disallow: /wp-admin/',
        'Allow: /wp-admin/admin-ajax.php',
        'Disallow: /wp-login.php',
        'Disallow: /?s=',
        'Disallow: /search/',
        'Disallow: /*?replytocom',
        'Disallow: /*/trackback/',
        'Disallow: /*.pdf$',
        'Disallow: /cart/',
        'Disallow: /checkout/',
        'Disallow: /my-account/',
        'Disallow: /*add-to-cart=*',
        '',
        'User-agent: GPTBot',
        'Disallow: /private/',
        '',
        'User-agent: Googlebot',
        'Allow: /wp-content/uploads/',
        '',
        'Sitemap: https://example.com/sitemap_index.xml',
      ].join('\n');
      const t = Date.now();
      expect(nonAiAccessChanges(wp, `${wp}\n`, O)).toEqual([]);
      expect(Date.now() - t).toBeLessThan(100);
    });
  });
});
