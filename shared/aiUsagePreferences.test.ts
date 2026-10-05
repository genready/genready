import { describe, it, expect } from 'vitest';
import {
  AI_USAGE_METRIC,
  AI_USAGE_PROBLEMS_METRIC,
  DEFAULT_CONTENT_SIGNAL_LINE,
  adviceFor,
  aiUsageChecklistEntries,
  combinedProblems,
  type IssueCode,
  type PreferenceIssue,
} from './aiUsagePreferences';
import { lintSte } from './content/steLint';

const ADVISED: IssueCode[] = [
  'missing',
  'between_agents',
  'outside_group',
  'bad_field_name',
  'bad_value',
  'conflict',
  'ietf_name_in_content_signal',
  'group_trap',
  'input_vs_block',
  'star_missing',
];

const issue = (code: IssueCode, over: Partial<PreferenceIssue> = {}): PreferenceIssue => ({
  code,
  severity: 'error',
  line: 4,
  bots: ['GPTBot'],
  ...over,
});

const stored = (issues: unknown) => ({
  agent_readiness_analysis: { aiUsagePreferences: { status: 'detected', details: { issues } } },
});

describe('adviceFor', () => {
  it('gives advice for every issue a person can fix', () => {
    for (const code of ADVISED) expect(adviceFor(issue(code))).not.toBeNull();
  });

  it('gives no advice for information-only issues', () => {
    expect(adviceFor(issue('unknown_key'))).toBeNull();
    expect(adviceFor(issue('cloudflare_managed'))).toBeNull();
  });

  it('ranks issues that change crawler access highest', () => {
    expect(adviceFor(issue('between_agents'))!.severity).toBe('high');
    expect(adviceFor(issue('outside_group'))!.severity).toBe('high');
    expect(adviceFor(issue('bad_value'))!.severity).toBe('medium');
    expect(adviceFor(issue('missing'))!.severity).toBe('low');
  });

  it('names the line and the crawlers', () => {
    expect(adviceFor(issue('between_agents'))!.problem).toContain('Line 4');
    expect(adviceFor(issue('group_trap'))!.problem).toContain('GPTBot');
  });

  it('drops bot names that are not plain tokens', () => {
    const advice = adviceFor(issue('group_trap', { bots: ['<script>', 'GPTBot'] }))!;
    expect(advice.problem).not.toContain('<script>');
  });

  it('tells the owner the exact line to add', () => {
    expect(adviceFor(issue('missing'))!.fix).toContain(DEFAULT_CONTENT_SIGNAL_LINE);
  });

  it('writes the copy in short, plain sentences', () => {
    for (const code of ADVISED) {
      const advice = adviceFor(issue(code))!;
      expect(lintSte(advice.problem)).toEqual([]);
      expect(lintSte(advice.fix)).toEqual([]);
    }
  });
});

describe('advice text', () => {
  it('uses no markdown backticks, which every surface shows as plain text', () => {
    for (const code of ADVISED) {
      const advice = adviceFor(issue(code))!;
      expect(`${advice.problem} ${advice.fix}`).not.toContain('`');
    }
  });
});

describe('stored data', () => {
  it('names at most five crawlers and counts the rest', () => {
    const bots = Array.from({ length: 12 }, (_, i) => `Bot${i}`);
    const advice = adviceFor(issue('group_trap', { bots }))!;
    expect(advice.problem).toContain('Bot4');
    expect(advice.problem).not.toContain('Bot5');
    expect(advice.problem).toContain('7 more');
  });

  it('keeps only well-formed stored issues and fields', () => {
    const entries = aiUsageChecklistEntries(
      stored([
        { code: 'group_trap', severity: 'warn', bots: 'GPTBot' },
        { code: 'missing', severity: 'nope' },
      ]),
    );
    expect(() => entries.map((e) => e.problem)).not.toThrow();
    expect(entries.map((e) => e.metric)).toEqual([AI_USAGE_PROBLEMS_METRIC]);
  });
});

describe('combinedProblems', () => {
  it('returns null when there is nothing to fix', () => {
    expect(combinedProblems([issue('missing'), issue('unknown_key')])).toBeNull();
  });

  it('takes the highest severity and joins the advice', () => {
    const out = combinedProblems([issue('bad_value'), issue('between_agents', { line: 2 })])!;
    expect(out.severity).toBe('high');
    expect(out.problem).toContain('Line 2');
    expect(out.problem).toContain('Line 4');
  });

  it('keeps the text short when there are many problems', () => {
    const many = Array.from({ length: 9 }, (_, i) => issue('bad_value', { line: i + 1 }));
    expect(combinedProblems(many)!.problem).toContain('4 more problems');
  });
});

describe('aiUsageChecklistEntries', () => {
  it('adds nothing for a report from before this check', () => {
    expect(aiUsageChecklistEntries({})).toEqual([]);
    expect(aiUsageChecklistEntries(undefined)).toEqual([]);
  });

  it('adds one entry for a missing preference', () => {
    const entries = aiUsageChecklistEntries(stored([issue('missing', { severity: 'warn' })]));
    expect(entries.map((e) => e.metric)).toEqual([AI_USAGE_METRIC]);
  });

  it('adds one combined entry for all problems and skips malformed issues', () => {
    const entries = aiUsageChecklistEntries(
      stored([issue('bad_value'), issue('conflict'), { code: 'nonsense' }, null]),
    );
    expect(entries.map((e) => e.metric)).toEqual([AI_USAGE_PROBLEMS_METRIC]);
  });
});
