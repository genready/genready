import { describe, it, expect } from 'vitest';
import { rescanIssueSchema, rescanVerdict } from './rescan';

describe('rescanVerdict', () => {
  it('follows the page through the run', () => {
    expect(rescanVerdict('pending', null, true)).toBe('waiting');
    expect(rescanVerdict('running', null, true)).toBe('checking');
    expect(rescanVerdict('failed', null, true)).toBe('error');
  });

  it('says whether the issue is gone', () => {
    expect(rescanVerdict('complete', false, true)).toBe('fixed');
    expect(rescanVerdict('complete', true, true)).toBe('still_failing');
  });

  it('claims nothing it cannot know', () => {
    expect(rescanVerdict('complete', null, true)).toBe('checked');
    expect(rescanVerdict('complete', false, false)).toBe('checked');
  });
});

describe('rescanIssueSchema', () => {
  it('caps what a client can store', () => {
    expect(
      rescanIssueSchema.safeParse({ metric: 'Schema Markup', title: 'Schema Markup' }).success,
    ).toBe(true);
    expect(rescanIssueSchema.safeParse({ metric: 'x'.repeat(121), title: 't' }).success).toBe(
      false,
    );
    expect(rescanIssueSchema.safeParse({ metric: ' ', title: 't' }).success).toBe(false);
  });
});
