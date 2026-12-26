import { z } from 'zod';
import type { GapKind } from './aiGaps';
import type { ListenSource } from './listen';

/** Types of the gap list API and the Zod schema of the brief text (phase 3b). */

const text = z.string().max(600);
/** 120 words of a pitch do not fit in 600 characters. */
const pitchBody = z.string().max(1000);
const list = z.array(text).max(10);

const articleBrief = z.object({
  kind: z.literal('article'),
  summary: text,
  whyItMatters: text,
  listsNow: list,
  offer: list,
  pitch: z.object({ subject: text, body: pitchBody }),
});

const platformBrief = z.object({
  kind: z.literal('platform'),
  summary: text,
  whyItMatters: text,
  ideas: z.array(z.object({ title: text, points: list })).length(3),
});

const ownSiteBrief = z.object({
  kind: z.literal('own_site'),
  summary: text,
  whyItMatters: text,
  questions: list,
  coveredByOthers: list,
  outline: list,
});

/** A thread to reply in (Listen). The points are what a reply can say, the user picks one or two. */
const listenThreadBrief = z.object({
  kind: z.literal('listen_thread'),
  summary: text,
  missing: list,
  points: z.array(z.string().max(400)).min(3).max(5),
  rulesUrl: z.string().url().nullable(),
  norms: z.array(text).length(3),
});

/** A topic that people ask about (Listen). */
const listenTopicBrief = z.object({
  kind: z.literal('listen_topic'),
  summary: text,
  whyItMatters: text,
  questions: list,
  outline: list,
});

export const briefContentSchema = z.discriminatedUnion('kind', [
  articleBrief,
  platformBrief,
  ownSiteBrief,
  listenThreadBrief,
  listenTopicBrief,
]);
export type BriefContent = z.infer<typeof briefContentSchema>;

export type BriefStatus = 'open' | 'done' | 'dismissed' | 'closed';

export interface GapPlace {
  placeKey: string;
  kind: GapKind;
  rank: number;
  title: string | null;
  host: string;
  /** Null for a platform. */
  url: string | null;
  answers: number;
  /** The prompt texts. */
  prompts: string[];
  /** The cited links on a platform, with the link text that the answer gave. Empty for a URL place. */
  examples: CitedLink[];
  brief: { id: string; status: BriefStatus } | null;
  /** A short line on the card. Null for a place without one. */
  note: string | null;
  /** Set for a listen card: where the post is and when it was posted. */
  listen: { source: ListenSource; community: string | null; postedAt: string | null } | null;
}

export interface CitedLink {
  url: string;
  /** Null when the answer gave no link text. */
  title: string | null;
}

/** One brief of the site in the "Your briefs" part: open, done or closed, not dismissed. */
export interface BriefSummary {
  id: string;
  placeKey: string;
  kind: GapKind;
  title: string | null;
  host: string;
  status: BriefStatus;
  createdAt: string;
  doneAt: string | null;
}

export interface GapList {
  weekStart: string | null;
  builtAt: string | null;
  places: GapPlace[];
  /** Null means no limit: a self-hosted copy. */
  briefsLeft: number | null;
  monthLabel: string;
  /** The briefs of the site, newest first, at most 20. They stay when the place leaves the list. */
  briefs: BriefSummary[];
}

/** The answers of a period: how many, and the share that name or cite the brand. */
export interface Share {
  answers: number;
  mentionedPct: number | null;
  citedPct: number | null;
}

/** Prove: did the work help? Built by the server in a later task. */
export interface ProveView {
  doneOn: string;
  endsOn: string;
  signal1: {
    state: 'named' | 'not_named' | 'unreadable' | 'live' | 'waiting' | 'removed';
    checkedOn: string | null;
    impressions: number | null;
    /** The score of the post of a reply (Listen). Null for other kinds. */
    score: number | null;
  };
  signal2: { before: Share; after: Share; placeNamesYou: number | null };
}

export interface BriefView {
  id: string;
  placeKey: string;
  kind: GapKind;
  title: string | null;
  prompts: { text: string; tracked: boolean }[];
  exampleUrls: string[];
  content: BriefContent;
  status: BriefStatus;
  resultUrl: string | null;
  createdAt: string;
  doneAt: string | null;
  prove: ProveView | null;
}
