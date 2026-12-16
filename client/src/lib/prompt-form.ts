/**
 * The state of the prompt review form (client/src/components/ai-visibility/
 * prompt-editor.tsx) and its rules. The limits and the final check come from
 * shared/, so the form and the server cannot disagree.
 */
import {
  DEFAULT_COUNTRY,
  MAX_BRAND_NAME_CHARS,
  MAX_BRAND_NAMES,
  MAX_PROMPT_CHARS,
  MAX_SEARCH_QUERY_CHARS,
  MAX_TRACK_PROMPTS,
  PROMPT_GROUPS,
  type PromptGroup,
  type PromptSource,
} from '@shared/aiTracking';
import {
  profileSaveBodySchema,
  toSingleLine,
  type ProfileSaveBody,
  type ProfileView,
  type SetupDraft,
} from '@shared/aiVisibilityTypes';

export interface PromptField {
  /** Stable in the form only: a new prompt has no id yet. */
  key: string;
  id?: string;
  text: string;
  searchQuery: string;
  group: PromptGroup;
  source: PromptSource;
}

export interface PromptForm {
  brandNames: string[];
  country: string;
  language: string | null;
  prompts: PromptField[];
}

export function formFromDraft(draft: SetupDraft): PromptForm {
  return {
    brandNames: draft.brandNames,
    country: draft.country,
    language: draft.language,
    prompts: draft.prompts.map(({ text, searchQuery, group, source }, i) => ({
      key: `draft-${i}`,
      text,
      searchQuery,
      group,
      source,
    })),
  };
}

export function formFromProfile(profile: ProfileView): PromptForm {
  return {
    brandNames: profile.brandNames,
    country: profile.country ?? DEFAULT_COUNTRY,
    language: profile.language,
    prompts: profile.prompts.map(({ id, text, searchQuery, group, source }) => ({
      key: id,
      id,
      text,
      searchQuery,
      group,
      source,
    })),
  };
}

/** For prompts by hand, after the suggestions failed. */
export function emptyForm(hostname: string): PromptForm {
  return { brandNames: [hostname], country: DEFAULT_COUNTRY, language: null, prompts: [] };
}

/** A prompt whose words the user changed is the user's own prompt. */
export function editPrompt(
  prompt: PromptField,
  change: Partial<Pick<PromptField, 'text' | 'searchQuery' | 'group'>>,
): PromptField {
  const next = { ...prompt, ...change };
  const sameWords = next.text === prompt.text && next.searchQuery === prompt.searchQuery;
  return sameWords ? next : { ...next, source: 'user' };
}

/** In the order of PROMPT_GROUPS, without the empty groups. */
export function promptsByGroup<T extends { group: PromptGroup }>(
  prompts: readonly T[],
): { group: PromptGroup; prompts: T[] }[] {
  return PROMPT_GROUPS.map((group) => ({
    group,
    prompts: prompts.filter((p) => p.group === group),
  })).filter((section) => section.prompts.length > 0);
}

/** The reason why the name cannot be added, or null. */
export function brandNameProblem(raw: string, names: readonly string[]): string | null {
  const name = toSingleLine(raw);
  if (name.length < 2) return 'Write at least 2 characters.';
  if (name.length > MAX_BRAND_NAME_CHARS) {
    return `Write at most ${MAX_BRAND_NAME_CHARS} characters.`;
  }
  if (names.some((n) => n.toLowerCase() === name.toLowerCase())) return 'This name is in the list.';
  if (names.length >= MAX_BRAND_NAMES) return `At most ${MAX_BRAND_NAMES} names.`;
  return null;
}

export interface FormErrors {
  brandNames?: string;
  country?: string;
  /** For the whole list of prompts. */
  prompts?: string;
  /** By the key of the prompt. */
  byPrompt: Record<string, { text?: string; searchQuery?: string }>;
}

const hasErrors = (e: FormErrors) =>
  Boolean(e.brandNames || e.country || e.prompts || Object.keys(e.byPrompt).length > 0);

function toBody(form: PromptForm): unknown {
  return {
    brandNames: form.brandNames,
    country: form.country,
    language: form.language,
    prompts: form.prompts.map(({ id, text, searchQuery, group, source }) => ({
      ...(id ? { id } : {}),
      text,
      searchQuery: toSingleLine(searchQuery) === '' ? text : searchQuery,
      group,
      source,
    })),
  };
}

function promptErrors(text: string, searchQuery: string, fields: ReadonlySet<string>) {
  if (fields.has('text')) {
    const empty = toSingleLine(text) === '';
    return {
      text: empty ? 'Write the prompt.' : `Write at most ${MAX_PROMPT_CHARS} characters.`,
    };
  }
  if (!fields.has('searchQuery')) return {};
  const long = `at most ${MAX_SEARCH_QUERY_CHARS} characters`;
  return {
    searchQuery:
      toSingleLine(searchQuery) === ''
        ? `This prompt is long. Write a short search of ${long}.`
        : `Write ${long}.`,
  };
}

/**
 * The prompts with the text of another one. The server compares the same way and
 * would keep only one of them. A saved prompt stays before a new one, and a
 * suggestion before words of the user, so the message is at the last change.
 */
function doubles(prompts: readonly PromptField[]): PromptField[] {
  const rank = (p: PromptField) => (p.id ? 0 : 2) + (p.source === 'user' ? 1 : 0);
  const seen = new Set<string>();
  return [...prompts]
    .sort((a, b) => rank(a) - rank(b))
    .filter(({ text }) => {
      const words = toSingleLine(text).toLowerCase();
      if (words === '') return false;
      const isDouble = seen.has(words);
      seen.add(words);
      return isDouble;
    });
}

export type CheckedForm = { ok: true; body: ProfileSaveBody } | { ok: false; errors: FormErrors };

/** The body to send, or the messages for the fields. The same schema as the server. */
export function checkForm(form: PromptForm): CheckedForm {
  const parsed = profileSaveBodySchema.safeParse(toBody(form));
  const same = doubles(form.prompts);
  if (parsed.success && same.length === 0) return { ok: true, body: parsed.data };
  const errors: FormErrors = { byPrompt: {} };
  const bad = new Map<number, Set<string>>();
  for (const { path } of parsed.error?.issues ?? []) {
    const [field, index, part] = path;
    if (field === 'brandNames') {
      errors.brandNames =
        form.brandNames.length === 0 ? 'Add at least one brand name.' : 'Check the brand names.';
    } else if (field === 'country') {
      errors.country = 'Select a country.';
    } else if (field === 'prompts' && typeof index === 'number') {
      bad.set(index, (bad.get(index) ?? new Set()).add(String(part)));
    } else if (field === 'prompts') {
      errors.prompts =
        form.prompts.length === 0
          ? 'Add at least one prompt.'
          : `At most ${MAX_TRACK_PROMPTS} prompts. Delete some.`;
    }
  }
  for (const [index, fields] of bad) {
    const { key, text, searchQuery } = form.prompts[index];
    errors.byPrompt[key] = promptErrors(text, searchQuery, fields);
  }
  for (const { key } of same) {
    errors.byPrompt[key] = { text: 'This prompt is in the list already.', ...errors.byPrompt[key] };
  }
  return {
    ok: false,
    errors: hasErrors(errors) ? errors : { ...errors, prompts: 'Check the prompts.' },
  };
}

/** True when the form holds something that a save would change. */
export function isChanged(form: PromptForm, saved: PromptForm): boolean {
  return JSON.stringify(form) !== JSON.stringify(saved);
}
