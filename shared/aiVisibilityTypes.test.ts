import { describe, expect, it } from 'vitest';
import { profileSaveBodySchema } from './aiVisibilityTypes';

const prompt = { text: 'What is GEO?', searchQuery: 'geo', group: 'topic', source: 'user' };
const body = (over: object = {}) => ({
  brandNames: ['GenReady'],
  country: 'BG',
  language: null,
  prompts: [prompt],
  ...over,
});
const ok = (over: object) => profileSaveBodySchema.safeParse(body(over)).success;

describe('profileSaveBodySchema', () => {
  it('makes one clean line of each text before it checks the length', () => {
    const parsed = profileSaveBodySchema.parse(
      body({ prompts: [{ ...prompt, text: ' What\u0000is\n GEO? ', branded: true }] }),
    );
    expect(parsed.prompts).toEqual([{ ...prompt, text: 'What is GEO?' }]);
    expect(ok({ prompts: [{ ...prompt, text: ' \n\u0000' }] })).toBe(false);
  });

  it('refuses values over the limits', () => {
    expect(ok({})).toBe(true);
    expect(ok({ prompts: Array(25).fill(prompt) })).toBe(true);
    expect(ok({ prompts: Array(26).fill(prompt) })).toBe(false);
    expect(ok({ prompts: [] })).toBe(false);
    expect(ok({ prompts: [{ ...prompt, text: 'a'.repeat(301) }] })).toBe(false);
    expect(ok({ prompts: [{ ...prompt, searchQuery: 'a'.repeat(121) }] })).toBe(false);
    expect(ok({ prompts: [{ ...prompt, id: 'not-a-uuid' }] })).toBe(false);
    expect(ok({ brandNames: [] })).toBe(false);
    expect(ok({ brandNames: ['a'] })).toBe(false);
    expect(ok({ brandNames: Array(11).fill('ab') })).toBe(false);
    expect(ok({ country: 'bg' })).toBe(false);
    expect(ok({ language: 'toolong-x' })).toBe(false);
  });

  it('takes a language code only', () => {
    for (const language of ['bg', 'pt-BR', 'zh-Hant', null]) expect(ok({ language })).toBe(true);
    for (const language of ['hello!!', 'English', 'b', '']) expect(ok({ language })).toBe(false);
  });
});
