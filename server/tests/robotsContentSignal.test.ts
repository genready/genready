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
      // The added * group repeats the owner's own values, not the default.
      'User-agent: GPTBot\nUser-agent: Googlebot\nDisallow: /private\nContent-Signal: ai-train=no\n\nUser-agent: *\nContent-Signal: ai-train=no\n',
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
