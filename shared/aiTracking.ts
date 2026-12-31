/** Constants of AI visibility tracking (phase 3a). Shared by the server and the client. */

export const AI_ENGINES = ['chatgpt', 'aioverview', 'aimode', 'gemini'] as const;
export type AiEngine = (typeof AI_ENGINES)[number];

/** 3b adds 'prove'. */
export const AI_RUN_KINDS = ['track', 'snapshot'] as const;
export type AiRunKind = (typeof AI_RUN_KINDS)[number];

export const AI_RUN_STATUSES = ['pending', 'submitted', 'done', 'failed', 'skipped'] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

export const PROMPT_GROUPS = ['problem', 'best', 'topic', 'alternatives', 'branded'] as const;
export type PromptGroup = (typeof PROMPT_GROUPS)[number];

export const PROMPT_SOURCES = ['search_console', 'site_content', 'llm', 'user'] as const;
export type PromptSource = (typeof PROMPT_SOURCES)[number];

/** No phase 3a code sets 'paused'. It is reserved. */
export const PROFILE_STATUSES = ['draft', 'active', 'paused'] as const;
export type ProfileStatus = (typeof PROFILE_STATUSES)[number];

export const SCHEDULES = ['mwf', 'tts'] as const;
export type Schedule = (typeof SCHEDULES)[number];

/** Vendor credits one answer costs on each engine. */
export const ENGINE_CREDITS: Readonly<Record<AiEngine, number>> = {
  chatgpt: 5,
  aioverview: 5,
  aimode: 4,
  gemini: 4,
};

/** The country of a profile that has none, and of a draft without Search Console data. */
export const DEFAULT_COUNTRY = 'US';

export const MAX_TRACK_PROMPTS = 25;
/** The setup suggests fewer than the maximum, so the user has free places for own prompts. */
export const SETUP_PROMPTS = 20;
/** The setup reads at most this many pages. The first ones are selected at the start. */
export const MAX_SETUP_PAGES = 10;
export const MAX_BRANDED_PROMPTS = 5;
export const SNAPSHOT_PROMPTS = 5;
export const MAX_PROMPT_CHARS = 300;
export const MAX_SEARCH_QUERY_CHARS = 120;
export const MAX_BRAND_NAMES = 10;
export const MAX_BRAND_NAME_CHARS = 80;
export const ANSWER_TEXT_RETENTION_DAYS = 90;
