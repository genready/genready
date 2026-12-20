/** Constants of the AI visibility gap list (phase 3b). Shared by the server and the client. */

export const GAP_KINDS = [
  'article',
  'platform',
  'own_site',
  'listen_thread',
  'listen_topic',
] as const;
export type GapKind = (typeof GAP_KINDS)[number];

/** The kinds that come from Listen (phase 3d): a thread to reply in, a topic to write about. */
export const LISTEN_KINDS = ['listen_thread', 'listen_topic'] as const;
export function isListenKind(kind: GapKind): boolean {
  return (LISTEN_KINDS as readonly string[]).includes(kind);
}

/** The three tabs of the list. A listen card sits in the tab of the work it asks for. */
export type GapTab = 'platform' | 'article' | 'own_site';
export function tabOf(kind: GapKind): GapTab {
  if (kind === 'listen_thread') return 'platform';
  if (kind === 'listen_topic') return 'own_site';
  return kind;
}

/** Days of `track` runs that the gap list reads. */
export const GAP_WINDOW_DAYS = 28;
/** Places that the model checks. */
export const GAP_MODEL_TOP = 30;
/** Places that are stored and shown. */
export const GAP_LIST_SIZE = 20;
/** Example URLs shown for a platform gap. */
export const PLATFORM_EXAMPLES = 5;
export const BRIEFS_PER_MONTH = 4;
export const PROVE_WEEKS = 4;
export const PITCH_MAX_WORDS = 120;
export const GAP_WEEKS_KEPT = 26;

/** Platforms where a site posts its own content. Registrable hosts. */
export const PLATFORM_HOSTS: readonly string[] = [
  'youtube.com',
  'reddit.com',
  'quora.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'tiktok.com',
  'instagram.com',
  'facebook.com',
  'medium.com',
  'github.com',
  'producthunt.com',
  'g2.com',
  'capterra.com',
  'trustpilot.com',
];
