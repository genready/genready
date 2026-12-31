/** Request and response shapes of the AI visibility routes. Shared by the server and the client. */
import { z } from 'zod';
import {
  MAX_BRAND_NAME_CHARS,
  MAX_BRAND_NAMES,
  MAX_PROMPT_CHARS,
  MAX_SEARCH_QUERY_CHARS,
  MAX_SETUP_PAGES,
  MAX_TRACK_PROMPTS,
  PROMPT_GROUPS,
  PROMPT_SOURCES,
  type AiEngine,
  type ProfileStatus,
  type PromptGroup,
  type PromptSource,
} from './aiTracking';
import { limitedList } from './limitedList';
import type { FixMarker } from './searchConsoleTypes';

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

export const setupBodySchema = z.object({
  useSearchConsole: z.boolean(),
  /** The pages that the user chose. Without them, the setup reads the most important ones. */
  pages: limitedList(z.array(z.string().min(1).max(8192)).min(1), MAX_SETUP_PAGES).optional(),
});
export type SetupBody = z.infer<typeof setupBodySchema>;

/** The server computes `branded` itself, so the body has no such field. */
export const profileSaveBodySchema = z.object({
  brandNames: limitedList(z.array(singleLine(2, MAX_BRAND_NAME_CHARS)).min(1), MAX_BRAND_NAMES),
  country: z.string().regex(/^[A-Z]{2}$/),
  language: singleLine(2, 8).pipe(z.string().regex(LANGUAGE_CODE)).nullable(),
  prompts: limitedList(
    z
      .array(
        z.object({
          id: z.string().uuid().optional(),
          text: singleLine(1, MAX_PROMPT_CHARS),
          searchQuery: singleLine(1, MAX_SEARCH_QUERY_CHARS),
          group: z.enum(PROMPT_GROUPS),
          source: z.enum(PROMPT_SOURCES),
        }),
      )
      .min(1),
    MAX_TRACK_PROMPTS,
  ),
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

/**
 * What a page report says about the free snapshot. `hidden`: no card, because no
 * snapshot can start from this report. `other_site`: the one snapshot or the one
 * site place of the account is used. `taken`: another account has verified the site.
 */
export type SnapshotOfferState =
  'hidden' | 'sign_up' | 'available' | 'queued' | 'running' | 'done' | 'other_site' | 'taken';

export interface SnapshotOffer {
  state: SnapshotOfferState;
  /** The host of the report. */
  hostname: string;
  /** The site of the snapshot. For `other_site` the site that is in the way, null when it is removed. */
  site: { id: string; hostname: string } | null;
  /** Only for `done`. */
  view: SnapshotView | null;
}

/** The numbers of one engine in one week, without the branded prompts. A percentage is 0 to 100. */
export interface EngineWeek {
  engine: AiEngine;
  /** The answers behind the percentages. At 0 the percentages are null. */
  answers: number;
  mentionedPct: number | null;
  citedPct: number | null;
  /** aioverview only: the share of the searches that showed an AI Overview. Null for the others. */
  aioPresentPct: number | null;
}

/** One week on all engines, without the branded prompts. `weekStart` is a Monday (UTC). */
export interface WeekView {
  weekStart: string;
  answers: number;
  mentionedPct: number | null;
  citedPct: number | null;
  /** The lowest and the highest mentioned percentage of one run day. Null with fewer than 2 run days. */
  lowPct: number | null;
  highPct: number | null;
  runDays: number;
  /** Every engine, in the order of AI_ENGINES. */
  engines: EngineWeek[];
  /** Null when the week has no branded prompt. */
  branded: { answers: number; mentionedPct: number | null } | null;
}

export const OVERVIEW_RANGES = ['12w', '6m', 'all'] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];

export interface AiVisibilityOverview {
  /** 'not_set_up': no reviewed prompts yet. 'draft': reviewed, and the tracking did not start yet. */
  state: 'not_set_up' | ProfileStatus;
  /**
   * 'waiting': a reviewed draft that starts when capacity is available. 'delayed': no checks
   * run now. A draft with 'ok' starts in minutes, or when the domain is verified.
   */
  capacity: 'ok' | 'waiting' | 'delayed';
  /** The next run day (UTC). Null when no run is planned. */
  nextCheck: string | null;
  /** The newest week with data, also when it is older than the range. */
  latestWeek: WeekView | null;
  /** Ascending. A week without data has no entry. */
  series: WeekView[];
  markers: FixMarker[];
  /** The days (UTC) on which a prompt was added, changed or removed, ascending. */
  promptChanges: string[];
  /** Of `latestWeek`: the hosts that the most answers cite. `count` is the number of answers. */
  topSources: { host: string; count: number }[];
  /** The domain has a Search Console property that the setup can read. */
  searchConsoleAvailable: boolean;
  /** The newest run day that still has open runs. Null when no run is open. */
  progress: RunProgress | null;
  /**
   * A reviewed draft that waits for the start limit of the plan: the starts allowed
   * in 30 days, and the day (UTC) when this domain can start. Null otherwise.
   */
  startLimit: { limit: number; nextStart: string } | null;
}

/**
 * The time left of a run day. 'range' before the speed is known. 'none' when
 * the runs do not move: paused, out of credits, or no answer for a while.
 */
export type ProgressEta =
  | { kind: 'minutes'; minutes: number }
  | { kind: 'range'; low: number; high: number }
  | { kind: 'none' };

export interface RunProgress {
  /** Done or failed: the runs that will not change any more. */
  done: number;
  total: number;
  eta: ProgressEta;
}

/**
 * What the prompt setup can read. `pages` are the URLs, the most important first: all
 * pages that the user can choose, or the one page of the report.
 */
export interface SetupSource {
  kind: 'site_analysis' | 'page_report' | 'none';
  /** The UTC day of the scan. Null for 'none'. */
  day: string | null;
  pages: string[];
}

/** 'failed' is also an answer without usable content: it is not in the percentages. */
export type RunResult =
  'named' | 'cited' | 'named_cited' | 'not_named' | 'no_aio' | 'failed' | 'pending';

export interface PromptRow {
  id: string;
  text: string;
  searchQuery: string;
  group: PromptGroup;
  branded: boolean;
  source: PromptSource;
  /** The newest run on each engine. Null when the prompt was not asked there yet. */
  latest: Record<AiEngine, { runId: string; runDate: string; result: RunResult } | null>;
}

export interface ProfileView {
  brandNames: string[];
  country: string | null;
  language: string | null;
  prompts: PromptRow[];
}

/** One prompt on the public API, without the ids of the dashboard. */
export interface VisibilityPrompt {
  text: string;
  group: PromptGroup;
  branded: boolean;
  /** The newest finished answer of each engine. Null when there is none yet. */
  latest: Record<AiEngine, { date: string; result: Exclude<RunResult, 'pending'> } | null>;
}

/** GET /api/v1/domains/:id/visibility. It names no cost, no capacity and no run. */
export interface VisibilityResults {
  state: AiVisibilityOverview['state'];
  /** The next run day (UTC). Null when no run is planned. */
  nextCheck: string | null;
  /** Why no new answers come. Null when checks run or nothing is set up. */
  waitingFor: 'verification' | 'start' | 'start_limit' | 'delayed' | null;
  /** The newest week with data, also when it is older than the range. */
  latestWeek: WeekView | null;
  /** Ascending. A week without data has no entry. */
  series: WeekView[];
  topSources: { host: string; count: number }[];
  /** The days on which a fix was verified, with the rules. */
  fixes: { date: string; ruleIds: string[] }[];
  /** The days (UTC) on which a prompt was added, changed or removed, ascending. */
  promptChanges: string[];
  prompts: VisibilityPrompt[];
}

export interface AnswerView {
  runId: string;
  engine: AiEngine;
  runDate: string;
  prompt: string;
  /** Null when the run has no answer, or the text is older than ANSWER_TEXT_RETENTION_DAYS. */
  text: string | null;
  sources: { position: number; url: string; label: string | null }[];
}

export interface ProfileSaveResult {
  status: ProfileStatus;
  /** True when this save started the tracking. */
  activated: boolean;
}
