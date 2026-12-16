import { describe, expect, it } from 'vitest';
import {
  MAX_BRAND_NAMES,
  MAX_PROMPT_CHARS,
  MAX_SEARCH_QUERY_CHARS,
  MAX_TRACK_PROMPTS,
} from '@shared/aiTracking';
import {
  brandNameProblem,
  checkForm,
  editPrompt,
  emptyForm,
  isChanged,
  promptsByGroup,
  type PromptField,
  type PromptForm,
} from './prompt-form';

const prompt = (key: string, over: Partial<PromptField> = {}): PromptField => ({
  key,
  text: `Question ${key}?`,
  searchQuery: `question ${key}`,
  group: 'topic',
  source: 'llm',
  ...over,
});
const form = (prompts: PromptField[]): PromptForm => ({ ...emptyForm('example.com'), prompts });
const errorsOf = (f: PromptForm) => {
  const checked = checkForm(f);
  return checked.ok ? null : checked.errors;
};

describe('checkForm', () => {
  it('uses the prompt as the search when the search is empty', () => {
    const checked = checkForm(form([prompt('a', { searchQuery: '  ' })]));
    expect(checked.ok && checked.body.prompts[0].searchQuery).toBe('Question a?');
  });

  it('asks for a short search when the prompt is too long for one', () => {
    const long = prompt('a', { text: 'x'.repeat(MAX_SEARCH_QUERY_CHARS + 1), searchQuery: '' });
    expect(errorsOf(form([long]))?.byPrompt.a.searchQuery).toContain('short search');
  });

  it('points at the prompt with the problem', () => {
    const bad = prompt('b', { text: 'x'.repeat(MAX_PROMPT_CHARS + 1) });
    expect(errorsOf(form([prompt('a'), bad]))?.byPrompt).toEqual({
      b: { text: `Write at most ${MAX_PROMPT_CHARS} characters.` },
    });
  });

  it('refuses no prompts, too many prompts and no brand name', () => {
    expect(errorsOf(form([]))?.prompts).toBe('Add at least one prompt.');
    const many = Array.from({ length: MAX_TRACK_PROMPTS + 1 }, (_, i) => prompt(String(i)));
    expect(errorsOf(form(many))?.prompts).toContain(`At most ${MAX_TRACK_PROMPTS}`);
    expect(errorsOf({ ...form([prompt('a')]), brandNames: [] })?.brandNames).toBeDefined();
  });

  it('marks the newer one of 2 prompts with the same text, by the rule of the server', () => {
    const text = 'This prompt is in the list already.';
    const saved = prompt('a', { id: '44444444-4444-4444-8444-000000000001', source: 'user' });
    const added = prompt('b', { text: ' question  A? ', source: 'user' });
    expect(errorsOf(form([added, saved]))?.byPrompt).toEqual({ b: { text } });
    // Of 2 suggestions, the one that the user changed.
    const changed = prompt('d', { text: 'QUESTION C?', source: 'user' });
    expect(errorsOf(form([prompt('c'), changed]))?.byPrompt).toEqual({ d: { text } });
    expect(errorsOf(form([prompt('a'), prompt('b')]))).toBeNull();
  });

  it('two empty prompts are empty, not the same', () => {
    const empty = [prompt('a', { text: '' }), prompt('b', { text: ' ' })];
    expect(errorsOf(form(empty))?.byPrompt).toEqual({
      a: { text: 'Write the prompt.' },
      b: { text: 'Write the prompt.' },
    });
  });

  it('shows a double together with the other problems', () => {
    const errors = errorsOf({
      ...form([prompt('a'), prompt('b', { text: 'Question a?' })]),
      brandNames: [],
    });
    expect(errors?.brandNames).toBeDefined();
    expect(errors?.byPrompt.b.text).toContain('already');
  });

  it('never fails without a message', () => {
    const errors = errorsOf({ ...form([prompt('a')]), language: 'not a language' });
    expect(errors?.prompts).toBeDefined();
  });
});

describe('the edits', () => {
  it('a new group keeps the source, and new words are of the user', () => {
    expect(editPrompt(prompt('a'), { group: 'best' }).source).toBe('llm');
    expect(editPrompt(prompt('a'), { text: 'New' }).source).toBe('user');
  });

  it('isChanged compares the content', () => {
    const before = form([prompt('a')]);
    expect(isChanged(form([prompt('a')]), before)).toBe(false);
    expect(isChanged(form([]), before)).toBe(true);
  });

  it('promptsByGroup leaves out the empty groups', () => {
    const sections = promptsByGroup([prompt('a'), prompt('b', { group: 'problem' })]);
    expect(sections.map((s) => s.group)).toEqual(['problem', 'topic']);
  });

  it('brandNameProblem covers the length, a double and the limit', () => {
    expect(brandNameProblem(' x ', [])).not.toBeNull();
    expect(brandNameProblem('EXAMPLE', ['Example'])).not.toBeNull();
    const full = Array.from({ length: MAX_BRAND_NAMES }, (_, i) => `name ${i}`);
    expect(brandNameProblem('Another', full)).toContain(String(MAX_BRAND_NAMES));
    expect(brandNameProblem('Another', ['Example'])).toBeNull();
  });
});
