import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import robotsParser from 'robots-parser';
import {
  METER,
  METER_MEASURED_NS,
  MAX_METERED_WORK,
  evalCallCharge,
  npmCallCharge,
  npmGroupCheck,
  nonAiAccessChangesWithLimits,
  MAX_AGENT_REPEATS_IN_GROUP,
  MAX_ENCODED_VALUE_CHARS,
  MAX_FILE_CHARS,
  MAX_GUARD_WORK,
  MAX_LINES,
  MAX_REPORTED_CHANGES,
  MAX_RULE_ENTRIES,
  MAX_RULE_LINES,
  MAX_VALUE_CHARS,
  MAX_WILDCARDS_PER_RULE,
  RobotsGuardTooLargeError,
  estimateWork,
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
      expect(() => nonAiAccessChanges(big, big, O)).toThrow(RobotsGuardTooLargeError);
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
      expect(() => nonAiAccessChanges(a, b, O)).toThrow(RobotsGuardTooLargeError);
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
    it('keeps a file at the rule-line cap inside the work budget', () => {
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
    it('passes a realistic WordPress + Yoast robots.txt far inside the budget', () => {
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
      expect(nonAiAccessChanges(wp, `${wp}\n`, O)).toEqual([]);
      expect(estimateWork(wp, `${wp}\n`)).toBeLessThan(MAX_GUARD_WORK / 100);
    });
  });

  describe('fix round 4: shape caps and a deterministic budget', () => {
    const tok = (i: number) => i.toString(36);
    const ua = (names: string[]) => names.map((n) => `User-agent: ${n}\n`).join('');
    const lines = (n: number, f: (i: number) => string) =>
      Array.from({ length: n }, (_, i) => f(i)).join('\n') + '\n';
    const cjk = (n: number) => '\u4e2d'.repeat(n);
    const groups = (n: number, perGroup: (g: number) => string) =>
      Array.from({ length: n }, (_, g) => `User-agent: bot${g}\n${perGroup(g)}`).join('');
    const refusedBy = (before: string, after: string, reason: RegExp) => {
      expect(() => estimateWork(before, after)).toThrow(reason);
      expect(() => nonAiAccessChanges(before, after, O)).toThrow(RobotsGuardTooLargeError);
    };
    /** Over the budget (or a cap): estimateWork says so, and the guard refuses with the typed error. */
    const overBudget = (before: string, after: string) => {
      let work = Infinity;
      try {
        work = estimateWork(before, after);
      } catch (e) {
        expect(e).toBeInstanceOf(RobotsGuardTooLargeError);
      }
      expect(work).toBeGreaterThan(MAX_GUARD_WORK);
      expect(() => nonAiAccessChanges(before, after, O)).toThrow(RobotsGuardTooLargeError);
    };

    const wp11 = [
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
    ];
    const bots = [
      ...NON_AI_AGENTS.slice(0, 11),
      'MJ12bot',
      'DotBot',
      'PetalBot',
      'SeznamBot',
      'Exabot',
      'Sogou',
      'Slurp',
      'ia_archiver',
      'Qwantify',
    ];
    const wpGroups = (distinct: boolean) =>
      bots
        .map(
          (b, g) =>
            `User-agent: ${b}\n${wp11.map((r) => (distinct ? r.replace(': /', `: /g${g}-`) : r)).join('\n')}\n`,
        )
        .join('\n');

    it('refuses every input that ran over 1 s at 981dc20, by a shape cap', () => {
      const star = (n: number) => 'User-agent: *\n'.repeat(n);
      refusedBy(star(8) + `Disallow: /0${'\u4e2d*'.repeat(181)}\n`, '', /repeats user-agent/);
      refusedBy(star(4) + `Disallow: /0${'\u4e2d*'.repeat(254)}\n`, '', /repeats user-agent/);
      refusedBy(star(100) + `Disallow: /0${'\u4e2d*'.repeat(48)}\n`, '', /repeats user-agent/);
      refusedBy(star(1) + `Disallow: /0${'\u4e2d*'.repeat(254)}\n`, '', /once encoded/);
      for (const c of ['\u4e2d*', '\u00e9*']) {
        refusedBy(
          star(1) + lines(2, (i) => `Disallow: /${tok(i)}${c.repeat(254)}`),
          '',
          /once encoded/,
        );
      }
      refusedBy(star(60) + lines(65, (i) => `Disallow: /${tok(i)}`), '', /repeats user-agent/);
      refusedBy(
        star(100) + lines(34, (i) => `Disallow: /a${tok(i)}`),
        star(100) + lines(34, (i) => `Disallow: /b${tok(i)}`),
        /repeats user-agent/,
      );
      refusedBy(
        star(1) + lines(2, (i) => `Disallow: /${tok(i)}${'*'.repeat(500)}`),
        '',
        /wildcards/,
      );
    });

    it('caps wildcards per rule', () => {
      const rule = (n: number) => `User-agent: *\nDisallow: /a${'*b'.repeat(n)}\n`;
      expect(estimateWork(rule(MAX_WILDCARDS_PER_RULE), '')).toBeLessThan(MAX_GUARD_WORK);
      refusedBy(rule(MAX_WILDCARDS_PER_RULE + 1), '', /wildcards/);
    });

    it('caps the rule length in the encoded form robots-parser stores', () => {
      // One CJK character is 9 characters once encoded: /%E4%B8%AD.
      const n = Math.floor((MAX_ENCODED_VALUE_CHARS - 1) / 9);
      const rule = (k: number) => `User-agent: *\nDisallow: /${cjk(k)}\n`;
      expect(estimateWork(rule(n), '')).toBeLessThan(MAX_GUARD_WORK);
      refusedBy(rule(n + 1), '', /once encoded/);
      expect(n + 2).toBeLessThan(MAX_VALUE_CHARS);
    });

    it('caps a token repeated in one group, by the robots-parser key', () => {
      const file = (names: string[]) => `${ua(names)}Disallow: /p\n`;
      expect(MAX_AGENT_REPEATS_IN_GROUP).toBe(2);
      expect(() => estimateWork(file(['*', '*']), '')).not.toThrow();
      refusedBy(file(['*', '*', '*']), '', /repeats user-agent/);
      refusedBy(file(['Googlebot', 'googlebot', 'Googlebot/2.1']), '', /repeats user-agent/);
      // A rule line starts a new group, so the same token may come back.
      const twice = `${file(['*', '*'])}${file(['*', '*'])}`;
      expect(() => estimateWork(twice, '')).not.toThrow();
    });

    it('both parsers keep a repeated token, so its rules are stored again', () => {
      const once = 'User-agent: Googlebot\nDisallow: /p\n';
      const twice = 'User-agent: Googlebot\nUser-agent: Googlebot\nDisallow: /p\n';
      expect(estimateWork(twice, twice)).toBeGreaterThan(estimateWork(once, once));
    });

    it('caps rules stored across the user-agents of their group', () => {
      const names = Array.from({ length: 100 }, (_, i) => `bot${i}`);
      const n = MAX_RULE_ENTRIES / names.length;
      expect(() =>
        estimateWork(ua(names) + lines(n, (i) => `Disallow: /${tok(i)}`), ''),
      ).not.toThrow();
      refusedBy(ua(names) + lines(n + 1, (i) => `Disallow: /${tok(i)}`), '', /stores more than/);
    });

    it('refuses every slow shape one step past its measured edge, by the budget', () => {
      // n = (largest n under the budget, measured in fix round 4) + 1. At the
      // edge each ran in 0.3-0.64 s on the 2-core host.
      const cases: [string, string][] = [
        // /*aaa... (500 chars) against its own probes: every step matches.
        ['User-agent: *\n' + lines(9, (i) => `Disallow: /*${'a'.repeat(496)}${tok(i)}`), ''],
        // 124 CJK rules that share a 110-character prefix (990 encoded).
        ['User-agent: *\n' + lines(124, (i) => `Disallow: /${cjk(110)}${tok(i)}`), ''],
        // 22 groups x 5 plain CJK rules (encoded ~1 kB each).
        [groups(22, (g) => lines(5, (i) => `Disallow: /${tok(g * 5 + i)}/${cjk(108)}`)), ''],
        // 61 groups x 5 one-star rules.
        [groups(61, (g) => lines(5, (i) => `Disallow: /${tok(g * 5 + i)}*/p`)), ''],
      ];
      for (const [b] of cases) overBudget(b, b);
      // 57 groups x 5 rules, every group different after the change.
      overBudget(
        groups(57, (g) => lines(5, (i) => `Disallow: /a${tok(g * 5 + i)}`)),
        groups(57, (g) => lines(5, (i) => `Allow: /b${tok(g * 5 + i)}*`)),
      );
    });

    it('sums the work of both files', () => {
      const a = 'User-agent: *\n' + lines(4, (i) => `Disallow: /*${'a'.repeat(400)}${tok(i)}`);
      const b = 'User-agent: *\n' + lines(4, (i) => `Disallow: /*${'b'.repeat(400)}${tok(i)}`);
      expect(estimateWork(a, b)).toBeGreaterThan(estimateWork(a, ''));
      expect(estimateWork(a, b)).toBeGreaterThan(estimateWork('', b));
    });

    it('passes 20 named-bot groups x 11 WordPress rules (220 rules), same or distinct paths', () => {
      for (const distinct of [false, true]) {
        const file = wpGroups(distinct);
        expect(file.match(/^(Allow|Disallow):/gm)).toHaveLength(220);
        expect(estimateWork(file, file)).toBeLessThan(MAX_GUARD_WORK / 3);
        expect(nonAiAccessChanges(file, file, O)).toEqual([]);
      }
    });

    it('still finds a change in the 220-rule file', () => {
      const before = wpGroups(true);
      const after = before.replace(
        'User-agent: Bingbot\nDisallow: /g1-wp-admin/',
        'User-agent: Bingbot\nAllow: /g1-wp-admin/',
      );
      const changes = nonAiAccessChanges(before, after, O);
      expect(changes.length).toBeGreaterThan(0);
      expect(new Set(changes.map((c) => c.agent))).toEqual(new Set(['Bingbot']));
      expect(new Set(changes.map((c) => c.parser))).toEqual(
        new Set(['robotsEval', 'robots-parser']),
      );
    });

    it('reports a change for every agent of a shared group, and only for them', () => {
      const names = Array.from({ length: 30 }, (_, i) => `crawler${i}`);
      const before = `${ua(names)}Disallow: /private/\n`;
      const moved = names.filter((n) => n !== 'crawler7');
      const after = `${ua(moved)}Disallow: /private/\n\nUser-agent: crawler7\nAllow: /\n`;
      const changes = nonAiAccessChanges(before, after, O);
      expect(new Set(changes.map((c) => c.agent))).toEqual(new Set(['crawler7']));
      const all = nonAiAccessChanges(before, 'User-agent: *\nAllow: /\n', O);
      expect(new Set(all.map((c) => c.agent))).toEqual(new Set(names));
      for (const name of names) {
        const mine = all.filter((c) => c.agent === name);
        expect(new Set(mine.map((c) => c.parser))).toEqual(
          new Set(['robotsEval', 'robots-parser']),
        );
      }
    });

    it('cuts the change list at MAX_REPORTED_CHANGES (any change is a refusal)', () => {
      const star = 'User-agent: *\n' + lines(100, (i) => `Disallow: /${tok(i)}*q`);
      const own = Array.from({ length: 99 }, (_, g) => `User-agent: bot${g}\nDisallow:\n`).join('');
      // Before: 99 bots have their own empty group. After: they fall back to `*`.
      const changes = nonAiAccessChanges(own + star, star, O);
      expect(changes).toHaveLength(MAX_REPORTED_CHANGES);
      expect(changes.every((c) => c.before && !c.after)).toBe(true);
    });

    it('reports changes agent by agent, then path by path, robotsEval first', () => {
      const changes = nonAiAccessChanges(
        'User-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /a\nDisallow: /b\n',
        '',
        O,
      );
      const order = changes.map((c) => `${c.agent} ${c.path} ${c.parser}`);
      const agents = changes.map((c) => c.agent);
      expect(agents.indexOf('Bingbot')).toBeGreaterThan(agents.lastIndexOf('Googlebot'));
      expect(order).toContain('Googlebot /a robotsEval');
      expect(order.indexOf('Googlebot /a robotsEval')).toBe(
        order.indexOf('Googlebot /a robots-parser') - 1,
      );
    });

    describe('fix round 5: in-run work meter', () => {
      const ESTIMATE_OFF = { maxEstimate: Infinity, maxMetered: MAX_METERED_WORK };
      /** `/` + k distinct CJK characters split into s + 1 parts by `*`. */
      const cjkRule = (seed: number, k: number, s: number) => {
        const chars = Array.from({ length: k }, (_, j) =>
          String.fromCharCode(0x4e00 + ((seed * k + j) % 20000)),
        );
        const per = Math.ceil(k / (s + 1));
        const parts = Array.from({ length: s + 1 }, (_, p) =>
          chars.slice(p * per, (p + 1) * per).join(''),
        );
        return '/' + parts.join('*');
      };
      /** The C3 finding: long CJK rules in an AI group, short rules in `*`. */
      const c3 = (ai: number, star: number, s: number, k: number, salt: number) =>
        'User-agent: GPTBot\n' +
        lines(ai, (i) => `Disallow: ${cjkRule(i + salt, k, s)}`) +
        '\nUser-agent: *\n' +
        lines(star, (i) => `Disallow: /s0x${i}`);
      const meterRefuses = (before: string, after: string) => {
        expect(() => nonAiAccessChanges(before, after, O)).toThrow(/metered work is over/);
      };

      it.each([
        [300, 200, 8, 112],
        [330, 170, 8, 112],
        [300, 200, 2, 112],
        [250, 250, 8, 100],
        [250, 250, 8, 60],
      ])(
        'refuses the C3 input %i/%i/%i/%i by the meter (the estimate lets it through)',
        (ai, star, s, k) => {
          const before = c3(ai, star, s, k, 0);
          const after = c3(ai, star, s, k, 1000);
          expect(estimateWork(before, after)).toBeLessThan(MAX_GUARD_WORK);
          meterRefuses(before, after);
        },
        30_000,
      );

      it('refuses the C3 input and the slow round-4 shapes by the meter alone (estimate off)', () => {
        const inputs: [string, string][] = [
          [c3(300, 200, 8, 112, 0), c3(300, 200, 8, 112, 1000)],
          // Past the estimate edge of fix round 4: /*aaa... and 61 groups x 5 one-star rules.
          ['User-agent: *\n' + lines(9, (i) => `Disallow: /*${'a'.repeat(496)}${tok(i)}`), ''],
          [groups(61, (g) => lines(5, (i) => `Disallow: /${tok(g * 5 + i)}*/p`)), ''],
        ].map(([b, a]) => [b, a || b]);
        for (const [before, after] of inputs) {
          expect(() => nonAiAccessChangesWithLimits(before, after, O, ESTIMATE_OFF)).toThrow(
            /metered work is over/,
          );
          expect(() => nonAiAccessChangesWithLimits(before, after, O, ESTIMATE_OFF)).toThrow(
            RobotsGuardTooLargeError,
          );
        }
      }, 30_000);

      it('keeps every meter weight at least 2x its measured cost', () => {
        for (const key of Object.keys(METER_MEASURED_NS) as (keyof typeof METER)[]) {
          expect(METER[key]).toBeGreaterThanOrEqual(2 * METER_MEASURED_NS[key]);
        }
      });

      it('charges one parser call at least the floor per rule and path character', () => {
        // C3 sizes: a 1,027-character %XX probe (342 escapes) against 400 short rules.
        const short = { rules: 400, literal: 2000, starred: 0 };
        const npm = npmCallCharge(1027, 342, 40, short);
        expect(npm).toBeGreaterThanOrEqual(400 * 1028 * 2 * METER_MEASURED_NS.npmPairChar);
        // The call alone (URL parse, %XX upper-casing) with no rules: ~22 us measured.
        const none = { rules: 0, literal: 0, starred: 0 };
        expect(npmCallCharge(1027, 342, 40, none)).toBeGreaterThanOrEqual(
          2 *
            (METER_MEASURED_NS.npmCall +
              1067 * METER_MEASURED_NS.npmChar +
              342 * METER_MEASURED_NS.npmEscape),
        );
        expect(npmCallCharge(1027, 342, 40, none)).toBeGreaterThanOrEqual(2 * 22_000);
        // Starred rule characters cost one step per path position in both parsers.
        const starred = { rules: 4, literal: 4, starred: 2000 };
        expect(npmCallCharge(1000, 0, 0, starred)).toBeGreaterThanOrEqual(
          2000 * 1001 * 2 * METER_MEASURED_NS.npmStar,
        );
        expect(evalCallCharge(1000, 9, starred)).toBeGreaterThanOrEqual(
          2000 * 1001 * 2 * METER_MEASURED_NS.evalStar,
        );
        // Literal rule characters (before the first `*`) cost one step each.
        const literal = { rules: 50, literal: 50_000, starred: 0 };
        expect(evalCallCharge(1100, 9, literal)).toBeGreaterThanOrEqual(
          50_000 * 2 * METER_MEASURED_NS.evalLiteral,
        );
      });

      it('passes realistic files with the meter well under its limit', () => {
        const wp =
          'User-agent: *\n' +
          wp11.join('\n') +
          '\nDisallow: /*add-to-cart=*\n\nUser-agent: GPTBot\nDisallow: /private/\n\n' +
          'User-agent: Googlebot\nAllow: /wp-content/uploads/\n\n' +
          'Sitemap: https://example.com/sitemap_index.xml\n';
        const small = nonAiAccessChangesWithLimits(wp, wp, O);
        expect(small.changes).toEqual([]);
        expect(small.metered).toBeLessThan(MAX_METERED_WORK / 100);
        const star = 'User-agent: *\n' + wp11.join('\n') + '\n\n';
        for (const distinct of [false, true]) {
          const file = star + wpGroups(distinct);
          const run = nonAiAccessChangesWithLimits(
            file,
            `${file}\nUser-agent: GPTBot\nDisallow: /\n`,
            O,
          );
          expect(run.changes).toEqual([]);
          expect(run.metered).toBeLessThan(MAX_METERED_WORK / 2);
        }
        const before = wpGroups(true);
        const after = before.replace(
          'User-agent: Bingbot\nDisallow: /g1-wp-admin/',
          'User-agent: Bingbot\nAllow: /g1-wp-admin/',
        );
        const changed = nonAiAccessChangesWithLimits(before, after, O);
        expect(new Set(changed.changes.map((c) => c.agent))).toEqual(new Set(['Bingbot']));
        expect(changed.metered).toBeLessThan(MAX_METERED_WORK / 2);
      });

      it('runs against robots-parser 3.0.1 exactly, pinned in package.json', () => {
        const require = createRequire(import.meta.url);
        const installed = JSON.parse(
          readFileSync(require.resolve('robots-parser/package.json'), 'utf8'),
        ) as { version: string };
        expect(installed.version).toBe('3.0.1');
        const pkg = JSON.parse(
          readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
        ) as { dependencies: Record<string, string> };
        expect(pkg.dependencies['robots-parser']).toBe('3.0.1');
      });

      it("selects the same robots-parser group as the parser's own _getRule", () => {
        const files = [
          'User-agent: *\nDisallow: /a\nAllow: /a/b\n\nUser-agent: Googlebot\nDisallow: /g\n',
          'User-agent: googlebot/2.1\nUser-agent: BINGBOT\nDisallow: /x\n\n' +
            'User-agent: *\nDisallow: /y\nDisallow: /*z$\n',
          'User-agent: msnbot\nDisallow:\n\nUser-agent: *\nDisallow: /\n',
          'User-agent: Googlebot\nUser-agent: Googlebot\nDisallow: /twice\n\n' +
            'User-agent: GPTBot\nDisallow: /\n',
          'Disallow: /orphan\nUser-agent: *\nDisallow: /q\n',
          wpGroups(true),
        ];
        const agents = [
          ...NON_AI_AGENTS,
          'msnbot',
          'GOOGLEBOT',
          'Googlebot/2.1',
          'googlebot-image',
          'bingbot',
          'MJ12bot',
        ];
        for (const file of files) {
          const parser = robotsParser(`${O}/robots.txt`, file);
          const table = (parser as unknown as { _rules: Record<string, { pattern: string }[]> })
            ._rules;
          const all = Object.values(table).flat();
          for (const agent of agents) {
            for (const rule of all) {
              const path = rule.pattern.replace(/\*/g, '').replace(/\$$/, '') || '/';
              const { group, rule: chosen } = npmGroupCheck(parser, agent, `${O}${path}`);
              if (chosen !== null) expect(group).toContain(chosen);
              if (group.includes(rule)) expect(chosen).not.toBeNull();
            }
          }
        }
      });

      it('refuses when robots-parser applies a rule outside the selected group', () => {
        const proto = Object.getPrototypeOf(robotsParser(`${O}/robots.txt`, '')) as {
          _getRule: (url: string, ua: string) => unknown;
        };
        const spy = vi
          .spyOn(proto, '_getRule')
          .mockReturnValue({ pattern: '/', allow: true, lineNumber: 1 });
        try {
          expect(() =>
            nonAiAccessChanges('User-agent: *\nDisallow: /a\n', 'User-agent: *\nDisallow: /a\n', O),
          ).toThrow(/outside the group/);
        } finally {
          spy.mockRestore();
        }
        const rules = 'User-agent: *\nDisallow: /a\n';
        expect(nonAiAccessChanges(rules, rules, O)).toEqual([]);
      });
    });
  });
});
