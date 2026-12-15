/** Request and response shapes of the AI visibility routes. Shared by the server and the client. */
import { z } from 'zod';
import {
  MAX_BRAND_NAME_CHARS,
  MAX_BRAND_NAMES,
  MAX_PROMPT_CHARS,
  MAX_SEARCH_QUERY_CHARS,
  MAX_TRACK_PROMPTS,
  PROMPT_GROUPS,
  PROMPT_SOURCES,
  type AiEngine,
  type PromptGroup,
  type PromptSource,
} from './aiTracking';

/** A prompt that the setup suggests. The user reviews it before it is saved. */
export interface DraftPrompt {
  text: string;
  /** The short Google search form, for AI Overviews. */
  searchQuery: string;
  group: PromptGroup;
  branded: boolean;
  source: PromptSource;
}

export interface SetupDraft {
  brandNames: string[];
  language: string | null;
  /** Upper-case alpha-2 code. */
  country: string;
  prompts: DraftPrompt[];
}

/** One line of text: control characters and runs of white space become one space. */
export function toSingleLine(value: string): string {
  return value.replace(/[\p{Cc}\s]+/gu, ' ').trim();
}

/** A language code such as "en", "pt-BR" or "zh-Hant". At most 8 characters. */
export const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i;

const singleLine = (min: number, max: number) =>
  z.string().transform(toSingleLine).pipe(z.string().min(min).max(max));

export const setupBodySchema = z.object({ useSearchConsole: z.boolean() });

/** The server computes `branded` itself, so the body has no such field. */
export const profileSaveBodySchema = z.object({
  brandNames: z.array(singleLine(2, MAX_BRAND_NAME_CHARS)).min(1).max(MAX_BRAND_NAMES),
  country: z.string().regex(/^[A-Z]{2}$/),
  language: singleLine(2, 8).pipe(z.string().regex(LANGUAGE_CODE)).nullable(),
  prompts: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        text: singleLine(1, MAX_PROMPT_CHARS),
        searchQuery: singleLine(1, MAX_SEARCH_QUERY_CHARS),
        group: z.enum(PROMPT_GROUPS),
        source: z.enum(PROMPT_SOURCES),
      }),
    )
    .min(1)
    .max(MAX_TRACK_PROMPTS),
});
export type ProfileSaveBody = z.infer<typeof profileSaveBodySchema>;

/** 'not_eligible': this account has no free snapshot for the domain and gets none. */
export type SnapshotStatus = 'not_eligible' | 'queued' | 'running' | 'done' | 'failed';

/** The free snapshot card. The counts and the prompts are filled when the snapshot runs or is done. */
export interface SnapshotView {
  status: SnapshotStatus;
  answers: number;
  mentioned: number;
  /** Every engine, in the order of AI_ENGINES. */
  engines: { engine: AiEngine; answers: number; mentioned: number }[];
  prompts: string[];
}
