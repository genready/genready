import { describe, it, expect } from 'vitest';
import robotsParser from 'robots-parser';
import {
  CLOUDFLARE_NOTE,
  applyContentSignal,
  sameAccess,
} from '../services/findings/robotsContentSignal';
import { analyzeAiUsagePreferences } from '../services/siteChecks/aiUsagePreferences';
import { isAllowed, parseRobots } from '../services/siteChecks/robotsEval';
import { DEFAULT_CONTENT_SIGNAL } from '@shared/aiUsagePreferences';
import { CLOUDFLARE_ROBOTS } from './fixtures/cloudflareRobots';
import { longPaths } from './helpers/eventLoopBlock';

const LINE = `Content-Signal: ${DEFAULT_CONTENT_SIGNAL}`;
const BOTS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'PerplexityBot',
  'Google-Extended',
];
const run = (text: string) => applyContentSignal(text, BOTS, DEFAULT_CONTENT_SIGNAL);

const FIXTURES: Record<string, string> = {
  allow_all: 'User-agent: *\nDisallow:\n',
  star_only: 'User-agent: *\nDisallow: /admin\n\nSitemap: https://e.com/sitemap.xml\n',
  ai_groups:
    'User-agent: *\nDisallow: /admin\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nAllow: /\nDisallow: /private\n',
  sitemap_inside_run:
    'User-agent: Googlebot\nSitemap: https://e.com/s.xml\nUser-agent: GPTBot\nDisallow: /x\n',
  no_star: 'User-agent: Googlebot\nDisallow: /private\n',
  blocked_star: 'User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n',
  plural_field: 'User-agent: *\nContent-Signals: ai-train=no\nAllow: /\n',
  between_agents:
    'User-agent: GPTBot\nContent-Signal: ai-train=no\nUser-agent: Googlebot\nDisallow: /private\n',
  agents_only_at_end: 'User-agent: *\nDisallow: /tmp\n\nUser-agent: Foo\n',
};

const AGENTS = [...BOTS, 'Googlebot', 'Bingbot', 'SomeOtherBot', 'Foo'];
const PATHS = ['/', '/admin', '/private', '/x', '/tmp', '/page'];

describe('applyContentSignal keeps crawler access', () => {
  it.each(Object.entries(FIXTURES))('in %s', (_name, text) => {
    const out = run(text);
    const before = parseRobots(text);
    const after = parseRobots(out.text);
    const rpBefore = robotsParser('https://e.com/robots.txt', text);
    const rpAfter = robotsParser('https://e.com/robots.txt', out.text);
    for (const agent of AGENTS) {
      for (const path of PATHS) {
        const google = isAllowed(before, agent, path);
        expect(isAllowed(after, agent, path)).toBe(google);
        const was = rpBefore.isAllowed(`https://e.com${path}`, agent) !== false;
        const now = rpAfter.isAllowed(`https://e.com${path}`, agent) !== false;
        expect(now === was || now === google).toBe(true);
      }
    }
  });

  it.each(Object.entries(FIXTURES))(
    'leaves no misplaced or missing signal in %s',
    (_name, text) => {
      const codes = analyzeAiUsagePreferences(run(text).text).issues.map((i) => i.code);
      expect(codes).not.toContain('between_agents');
      expect(codes).not.toContain('outside_group');
      expect(codes).not.toContain('missing');
    },
  );
});

describe('applyContentSignal edits', () => {
  it('adds the line to * and to each AI crawler group', () => {
    const out = run(FIXTURES.ai_groups);
    expect(out.added).toBe(2);
    expect(out.text).toBe(
      `User-agent: *\nDisallow: /admin\n${LINE}\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nAllow: /\nDisallow: /private\n${LINE}\n`,
    );
  });

  it('skips a group that blocks the whole site', () => {
    expect(run(FIXTURES.blocked_star).text).toBe(
      `User-agent: *\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n${LINE}\n`,
    );
  });

  it('appends a * group when there is none', () => {
    const out = run(FIXTURES.no_star);
    expect(out.text).toBe(`User-agent: Googlebot\nDisallow: /private\n\nUser-agent: *\n${LINE}\n`);
    expect(out.added).toBe(1);
  });

  it('renames a misspelled field and keeps its values', () => {
    const out = run(FIXTURES.plural_field);
    expect(out.text).toBe('User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n');
    expect(out.repaired).toBe(1);
    expect(out.added).toBe(0);
  });

  it('removes bad values and keeps the good ones', () => {
    const out = run('User-agent: *\nContent-Signal: ai-train=maybe, search=yes\nAllow: /\n');
    expect(out.text).toBe('User-agent: *\nContent-Signal: search=yes\nAllow: /\n');
  });

  it('moves a signal from between User-agent lines to the end of its group', () => {
    const out = run(FIXTURES.between_agents);
    expect(out.text).toBe(
      // The owner's line belongs to one group, so the new * group gets the default.
      `User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /private\nContent-Signal: ai-train=no\n\nUser-agent: *\n${LINE}\n`,
    );
    expect(out.repaired).toBe(1);
  });

  it("keeps the owner's own values", () => {
    const text = 'User-agent: *\nContent-Signal: ai-train=yes\nAllow: /\n';
    expect(run(text)).toMatchObject({ text, added: 0, repaired: 0, needsHumanInput: false });
  });

  it('leaves a Cloudflare managed file alone and says where to change it', () => {
    const out = run(CLOUDFLARE_ROBOTS);
    expect(out.text).toBe(CLOUDFLARE_ROBOTS);
    expect(out.notes).toEqual([CLOUDFLARE_NOTE]);
    expect(out.needsHumanInput).toBe(true);
  });

  it('asks the owner to choose when two lines disagree', () => {
    const text =
      'User-agent: *\nContent-Signal: ai-train=no\nAllow: /\n\nUser-agent: *\nContent-Signal: ai-train=yes\n';
    const out = run(text);
    expect(out.needsHumanInput).toBe(true);
    expect(out.notes.join(' ')).toContain('Choose one value');
  });
});

describe('sameAccess', () => {
  it('rejects a change in what a crawler may read', () => {
    expect(
      sameAccess('User-agent: *\nDisallow: /p\n', 'User-agent: *\nDisallow:\n', ['Googlebot']),
    ).toBe(false);
  });

  it('accepts a change that makes robots-parser agree with Google', () => {
    expect(
      sameAccess(
        FIXTURES.between_agents,
        'User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /private\nContent-Signal: ai-train=no\n',
        ['GPTBot', 'Googlebot'],
      ),
    ).toBe(true);
  });
});

describe('applyContentSignal and the owner values', () => {
  it('uses the values the file already declares for the lines it adds', () => {
    const text =
      'User-agent: *\nAllow: /\n\nUser-agent: Cohere-ai\nAllow: /\n\nContent-Signal: ai-train=yes, search=yes, ai-input=yes\n';
    const out = run(text);
    expect(out.text).toBe(
      'User-agent: *\nAllow: /\nContent-Signal: search=yes, ai-input=yes, ai-train=yes\n\nUser-agent: Cohere-ai\nAllow: /\n\nContent-Signal: ai-train=yes, search=yes, ai-input=yes\n',
    );
    expect(out.notes.join(' ')).toContain('values your robots.txt already declares');
  });

  it('uses the default when the declared lines disagree', () => {
    const text =
      'User-agent: GPTBot\nAllow: /\nContent-Signal: ai-train=yes\n\nUser-agent: ClaudeBot\nAllow: /\nContent-Signal: ai-train=no\n\nUser-agent: *\nAllow: /\n';
    expect(run(text).text).toContain(`User-agent: *\nAllow: /\n${LINE}`);
  });
});

describe('review fixes', () => {
  const rp = (text: string, agent: string, path: string) =>
    robotsParser('https://e.com/robots.txt', text).isAllowed(`https://e.com${path}`, agent) !==
    false;

  it('never deletes a rule hidden behind a lone CR', () => {
    const text =
      'User-agent: *\nDisallow: /admin\nContent-Signal: ai-train=maybe\rDisallow: /secret\n';
    const out = run(text);
    expect(rp(out.text, 'Googlebot', '/secret')).toBe(false);
    expect(isAllowed(parseRobots(out.text), 'Googlebot', '/secret')).toBe(false);
  });

  it('reads a CR-only file and adds nothing it already declares', () => {
    const text = `User-agent: *\r${LINE}\rDisallow: /admin\r`;
    expect(run(text)).toMatchObject({ added: 0, repaired: 0 });
  });

  it('closes a last group without rules before it appends the * group', () => {
    expect(run('User-agent: CCBot\nContent-Signal: ai-train=yes\n').text).toBe(
      `User-agent: CCBot\nContent-Signal: ai-train=yes\nDisallow:\n\nUser-agent: *\n${LINE}\n`,
    );
  });

  it('never gives a new group rules that robots-parser reads under another spelling', () => {
    // robots-parser does not read useragent: as a User-agent line.
    const text = 'Allow: /*.pdf$\nuseragent: PerplexityBot\nDisallow: /*.pdf$\n';
    const out = run(text);
    for (const agent of ['GPTBot', 'Googlebot']) {
      const google = isAllowed(parseRobots(text), agent, '/zz.pdf');
      const now = rp(out.text, agent, '/zz.pdf');
      expect(now === rp(text, agent, '/zz.pdf') || now === google).toBe(true);
    }
  });

  it('never leaves a signal between User-agent lines, and a second run changes nothing', () => {
    for (const text of [
      'User-agent: CCBot\nContent-Signal: ai-train=yes\n',
      'User-agent: GPTBot\nContent-Signal: search=yes\nDisallow: /x\n\nUser-agent: CCBot\nContent-Signal: ai-train=yes\n',
      ...Object.values(FIXTURES),
    ]) {
      const once = run(text).text;
      const codes = analyzeAiUsagePreferences(once).issues.map((i) => i.code);
      expect(codes).not.toContain('between_agents');
      expect(run(once).text).toBe(once);
    }
  });

  it("does not spread one crawler's own line to every crawler", () => {
    const blocked = run(
      'User-agent: *\nDisallow: /admin\n\nUser-agent: CCBot\nContent-Signal: search=no, ai-input=no, ai-train=no\nDisallow: /\n',
    );
    expect(blocked.text).toContain(`Disallow: /admin\n${LINE}`);
    const attached = run('User-agent: PerplexityBot\nAllow: /\nContent-Signal: ai-train=yes\n');
    expect(attached.text).toContain(`User-agent: *\n${LINE}`);
  });

  it('declares for every AI crawler the lint checks, not only the fix-file list', () => {
    const out = run(
      'User-agent: *\nAllow: /\n\nUser-agent: CCBot\nDisallow: /private\n\nUser-agent: anthropic-ai\nDisallow: /tmp\n',
    );
    const codes = analyzeAiUsagePreferences(out.text).issues.map((i) => i.code);
    expect(codes).not.toContain('group_trap');
  });

  it('checks every crawler the file names, including versioned names', () => {
    const text =
      'User-agent: *\nDisallow: /\n\nUser-agent: Applebot/1.0\nContent-Signal: ai-train=no\nUser-agent: GPTBot\nAllow: /\n';
    const out = run(text);
    for (const agent of ['Applebot', 'Applebot/1.0']) {
      const google = isAllowed(parseRobots(text), agent, '/');
      const now = rp(out.text, agent, '/');
      expect(now === rp(text, agent, '/') || now === google).toBe(true);
    }
  });

  it('stays fast on hostile and very large files', () => {
    const redos = `User-agent: *\nDisallow: /*a*a*a*a*a*a*b\nDisallow: /${'a'.repeat(80)}\n`;
    const big = `User-agent: *\n${Array.from({ length: 30000 }, (_, i) => `Disallow: /p${i}`).join('\n')}\n`;
    const start = Date.now();
    run(redos);
    const out = run(big);
    expect(Date.now() - start).toBeLessThan(1500);
    expect(out.text).toBe(big);
    expect(out.needsHumanInput).toBe(true);
  });
});

describe('applyContentSignal and crawlers outside the core AI list', () => {
  // A crawler with its own group ignores the `*` group, so each of these groups
  // needs its own Content-Signal line. This is the shape genready.ai itself had.
  const NAMES = ['Claude-User', 'Perplexity-User', 'Applebot-Extended', 'Bytespider'];
  const file = [
    'User-agent: *',
    'Allow: /',
    '',
    ...NAMES.flatMap((name) => [`User-agent: ${name}`, 'Allow: /', '']),
  ].join('\n');

  it('adds the signal to a group named for one of them', () => {
    const result = run(file);
    const lines = result.text.split('\n');

    for (const name of NAMES) {
      const start = lines.indexOf(`User-agent: ${name}`);
      const group = lines.slice(
        start,
        lines.indexOf('', start) === -1 ? undefined : lines.indexOf('', start),
      );
      expect(
        group.some((l) => l.startsWith('Content-Signal:')),
        `${name} has no signal`,
      ).toBe(true);
    }
    expect(result.added).toBe(NAMES.length + 1);
  });
});

describe('a robots.txt that takes too long to check', () => {
  it('is returned as it is, with a note for the owner', () => {
    const text = `User-agent: *\n${'Disallow: /*a*b\n'.repeat(500)}${longPaths(40)
      .map((p) => `Disallow: ${p}\n`)
      .join('')}`;
    const out = run(text);
    expect(out.text).toBe(text);
    expect(out.summary).toEqual([expect.stringContaining('too large to change safely')]);
    expect(out.needsHumanInput).toBe(true);
  });
});
