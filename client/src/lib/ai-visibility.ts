/**
 * Copy and small pure helpers for the AI visibility UI
 * (client/src/components/ai-visibility/). No React here, so each rule is
 * tested on its own.
 */
import { BRIEFS_PER_MONTH, GAP_WINDOW_DAYS } from '@shared/aiGaps';
import {
  ANSWER_TEXT_RETENTION_DAYS,
  MAX_BRANDED_PROMPTS,
  MAX_TRACK_PROMPTS,
  type AiEngine,
  type PromptGroup,
} from '@shared/aiTracking';
import type {
  AiVisibilityOverview,
  RunProgress,
  RunResult,
  SetupSource,
  WeekView,
} from '@shared/aiVisibilityTypes';
import { formatCount, formatDay, plural } from './search-console';

export const COPY = {
  loading: 'Loading AI visibility...',
  loadError: 'Could not load AI visibility.',
  retry: 'Try again',

  // Not set up, and the states before the first numbers
  intro:
    'See how often ChatGPT, Gemini and Google AI name your brand and link to your site. GenReady asks them your prompts 3 times a week.',
  setUp: 'Set up tracking',
  verifyFirst: 'Verify this site to track it',
  waitingForCapacity: 'Tracking starts when capacity is available',
  startLimit: (limit: number, day: string) =>
    `Your plan starts tracking on up to ${limit} new sites in 30 days. This site starts on ${formatDay(day, false)}.`,
  startsSoon: 'Tracking starts in about 2 minutes.',
  firstAnswersSoon: 'The first answers arrive soon.',
  nextCheckDelayed: 'Next check delayed',
  editPrompts: 'Edit prompts',

  // Review dialog, step 1
  setupTitle: 'Set up AI visibility tracking',
  showPages: (count: number) => `Show the ${plural(count, 'page', 'pages')}`,
  useSearchConsole: 'Use my Search Console queries to suggest prompts',
  useSearchConsoleHint:
    'GenReady sends your top 100 queries of the last 28 days to an AI model. It does not store the list, and the model is not trained on it.',
  suggest: 'Suggest prompts',
  suggesting: 'Writing your prompts. This can take up to 2 minutes.',
  addByHand: 'Add prompts by hand',

  // Review dialog, step 2
  reviewTitle: 'Choose the prompts to track',
  editTitle: 'Edit the prompts you track',
  stepLabels: ['Prompts', 'Brand', 'Country'],
  brandTitle: 'Choose your brand names',
  brandText: 'Check the names that people use for your brand. Delete the ones that are wrong.',
  countryTitle: 'Choose the country',
  countryText: 'Choose the country where your customers are.',
  next: 'Next',
  back: 'Back',
  reviewText:
    'GenReady asks these prompts in ChatGPT, Gemini, Google AI Mode and Google Search 3 times a week. Edit or delete the ones that do not fit.',
  noPrompts: 'No prompts yet. Add the first one.',
  addPrompt: 'Add prompt',
  promptLabel: 'Prompt',
  searchLabel: 'Google search',
  searchHint: 'The short form for Google Search. If you leave it empty, GenReady uses the prompt.',
  groupLabel: 'Group',
  brandLabel: 'Brand names',
  brandHint: 'An answer counts as named when it contains one of these names.',
  addName: 'Add name',
  countryLabel: 'Country',
  countryHint: 'The AI engines answer as if the person is in this country.',
  countriesFailed: 'Could not load the other countries. You can still save.',
  start: 'Start tracking',
  save: 'Save prompts',
  saving: 'Saving...',
  started: 'Tracking started',
  saved: 'Prompts saved',
  checkFields: 'Some fields need a change. See the messages above.',
  saveFailed: 'Could not save. Your changes are still here. Try again.',

  // Closing the dialog
  discardTitle: 'Close without saving?',
  discardText: 'Your changes will be lost.',
  stopTitle: 'Stop waiting?',
  stopText: 'The prompt suggestions will be lost.',
  keepOpen: 'Keep open',
  closeAnyway: 'Close',

  // Numbers, table and answers
  chartTitle: 'Week by week',
  chartEmpty: 'No answers in this range.',
  promptsTitle: 'Latest answer to each prompt',
  sourcesTitle: 'Sites that AI answers cite most',
  noSources: 'The answers cite no sites yet.',
  textExpired: `Answer text kept for ${ANSWER_TEXT_RETENTION_DAYS} days`,
  noAioText: 'Google showed no AI Overview for this search.',
  noText: 'This answer has no text.',

  // Free snapshot
  snapshotQueued: 'Your AI snapshot is in the queue',
  snapshotQueuedText:
    'GenReady will ask 4 AI engines about your site. The result shows here when it is ready.',
  noSnapshot: 'This site has no AI snapshot',
  noSnapshotText:
    'GenReady makes one snapshot for each account, for the first site that has a finished page scan. If you have no snapshot yet, scan a page of this site and come back.',
  upgradeTitle: 'Track your brand in AI answers',
  upgradeText: `Paid plans ask up to ${MAX_TRACK_PROMPTS} prompts 3 times a week and show how often AI names and cites your site.`,
  seePlans: 'See plans',

  // Where to add your site (the gap list). The user sees a brief as a "plan".
  gapsTitle: 'Where to add your site',
  gapsIntro: 'AI answers for your prompts cite these places. Your brand is not there yet.',
  gapsEmpty: 'No places yet. The list fills after the first week of answers.',
  kindLabel: {
    platform: 'Post here',
    article: 'Ask to be listed',
    own_site: 'Write your own page',
    listen_thread: 'Post here',
    listen_topic: 'Write your own page',
  },
  kindIntro: {
    platform: 'Platforms that AI cites. Post content here that answers your prompts.',
    article: 'Lists and reviews that AI cites. Ask the author to add your brand.',
    own_site: 'AI cites these pages of other brands. Write a page like it on your site.',
    listen_thread: 'Platforms that AI cites. Post content here that answers your prompts.',
    listen_topic: 'AI cites these pages of other brands. Write a page like it on your site.',
  },
  kindEmpty: 'No places of this kind this week.',
  examplesOn: (noun: string, platform: string) => `AI cites these ${noun} on ${platform}`,
  placeLink: {
    article: 'The list that AI cites',
    own_site: 'The page of the other brand',
    listen_thread: 'The thread',
    listen_topic: 'Posts behind this idea',
  },
  // Listen cards (phase 3d)
  newThisWeek: 'New this week',
  aiCitesThread: 'AI cites this thread',
  citedIn: (answers: number, prompts: number) =>
    `AI cited it in ${plural(answers, 'answer', 'answers')}, for ${prompts} of your prompts, in the last ${GAP_WINDOW_DAYS / 7} weeks`,
  briefsLeft: (n: number, month: string) => `${n} of ${BRIEFS_PER_MONTH} plans left in ${month}`,
  noBriefsLeft: `You used ${BRIEFS_PER_MONTH} plans for this site this month. The count starts again next month.`,
  morePrompts: (n: number) => `+${plural(n, 'more prompt', 'more prompts')}`,
  fewerPrompts: 'Show fewer prompts',
  writingBrief: 'Writing...',
  writingBriefHint: 'GenReady is writing your plan. This can take up to 2 minutes.',
  briefFailed: 'Could not write the plan. Try again in a few minutes. It does not count.',
  yourBriefsTitle: 'Your plans',
  briefStatus: { open: 'Plan ready', done: 'Done', dismissed: 'Dismissed', closed: 'Closed' },

  // The brief
  markDone: 'I did it',
  confirmDone: 'Mark as done',
  cancel: 'Cancel',
  dismiss: 'Dismiss',
  resultUrlLabel: {
    article: 'Link (optional)',
    platform: 'Link to your post or video',
    own_site: 'Link to the new page',
    listen_thread: 'Link to your reply',
    listen_topic: 'Link to the new page',
  },
  actionFailed: 'Could not save. Try again.',
  briefLoadError: 'Could not load the plan.',
  promptsHeading: 'Prompts that cite it',
  promptsHeadingListen: 'Your prompts for this',
  topicPostsHeading: 'Posts behind this idea',
  threadAsks: 'What the thread asks',
  repliesMiss: 'What the replies miss',
  replyPoints: 'Points you can make (pick 1 or 2)',
  beforeYouPost: 'Before you post',
  rulesOf: (community: string | null) =>
    community ? `Read the rules of r/${community}` : 'Read the rules of the community',
  replyLinkHint:
    'Paste the link of your reply. On Reddit, open your reply in a browser and copy the address. A share link with /s/ does not work.',
  notTracked: 'No longer tracked',
  examplesHeading: 'Cited examples',
  whyItMatters: 'Why it matters',
  listsNow: 'What the page lists now',
  offer: 'What to offer the author',
  ideasHeading: 'Three ideas',
  questionsHeading: 'Questions the page must answer',
  coveredByOthers: 'What other pages cover that yours does not',
  outlineHeading: 'Heading outline',
  pitchHeading: 'Pitch email',
  pitchSubject: 'Subject',
  copyPitch: 'Copy the email',
  copied: 'Copied',
  copyFailed: 'Could not copy. Select the text and copy it by hand.',

  // Prove
  proveTitle: 'Did it work?',
  proveDates: (doneOn: string, endsOn: string) =>
    `Done on ${formatDay(doneOn)}. GenReady checks until ${formatDay(endsOn)}.`,
  signal1Title: 'The place names you',
  signal2Title: 'AI names you',
  proveWaiting: 'First check within a week',
  proveLive: 'Live',
  proveNamed: 'Names you',
  proveNotNamed: 'Does not name you yet',
  replyTitle: 'Your reply',
  replyLive: 'Your reply is live',
  replyRemoved: 'Your reply was removed',
  replyUnreadable: 'Could not check your reply',
  replyScore: (n: number) => `Score ${n}`,
  threadNamesYou: (n: number) =>
    `${plural(n, 'answer', 'answers')} now ${n === 1 ? 'cites' : 'cite'} the thread and ${n === 1 ? 'names' : 'name'} you`,
  unreadable: 'Could not read the page',
  checkedOn: (day: string) => `Checked on ${formatDay(day)}`,
  impressions: (n: number) => `${formatCount(n)} Search Console impressions`,
  before: 'Before',
  after: 'After',
  proveCited: (pct: number) => `Cites your site in ${pct}%`,
  yourLink: 'Your link',
  ofAnswers: (n: number) => `from ${plural(n, 'answer', 'answers')}`,
  linkRequired: 'Add the link to what you made.',
  noAnswers: 'No answers',
  placeNamesYou: (n: number) =>
    `${plural(n, 'answer', 'answers')} now ${n === 1 ? 'cites' : 'cite'} the place and ${n === 1 ? 'names' : 'name'} you`,
} as const;

export const ENGINE_LABELS: Record<AiEngine, string> = {
  chatgpt: 'ChatGPT',
  aioverview: 'Google AI Overview',
  aimode: 'Google AI Mode',
  gemini: 'Gemini',
};

export const GROUP_LABELS: Record<PromptGroup, string> = {
  problem: 'Problems and how-to',
  best: 'Best and recommended',
  topic: 'Topics',
  alternatives: 'Alternatives',
  branded: 'Your brand',
};

export const RESULT_LABELS: Record<RunResult, string> = {
  named: 'Named',
  cited: 'Cited',
  named_cited: 'Named and cited',
  not_named: 'Not named',
  no_aio: 'No AI Overview',
  failed: 'Failed',
  pending: 'Waiting',
};

// --- Numbers ------------------------------------------------------------------------

export function formatPct(n: number | null): string {
  return n === null ? '-' : `${Math.round(n)}%`;
}

/** "28-40%", or null with fewer than 2 run days. */
export function formatRange(week: Pick<WeekView, 'lowPct' | 'highPct'>): string | null {
  if (week.lowPct === null || week.highPct === null) return null;
  return `${Math.round(week.lowPct)}-${Math.round(week.highPct)}%`;
}

export function headline(week: WeekView): string {
  const range = formatRange(week);
  return `Named in ${formatPct(week.mentionedPct)} of AI answers${range ? ` (${range})` : ''}`;
}

const DAY_MS = 86_400_000;

/** The Monday (UTC) of the week of `date`, as YYYY-MM-DD. */
export function mondayOf(date: Date): string {
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - daysSinceMonday * DAY_MS).toISOString().slice(0, 10);
}

/** The newest week with data can be older than this week, and then the line names it. */
export function sampleLine(week: WeekView, now: Date = new Date()): string {
  const when =
    week.weekStart === mondayOf(now) ? 'this week' : `in the week of ${formatDay(week.weekStart)}`;
  return `from ${plural(week.answers, 'answer', 'answers')} ${when}`;
}

export function brandedLine(branded: NonNullable<WeekView['branded']>): string {
  const answers = plural(branded.answers, 'answer', 'answers');
  return `Prompts with your brand name are counted separately: named in ${formatPct(branded.mentionedPct)} of ${answers}.`;
}

export function snapshotLine(mentioned: number, answers: number): string {
  return `Your brand appears in ${formatCount(mentioned)} of ${formatCount(answers)} AI answers`;
}

const ASK_LINE = 'and suggests questions that your customers could ask AI.';

/** What step 1 of the setup reads. Undefined while the source loads or when it does not load. */
export function setupSourceText(source: SetupSource | undefined): string {
  if (!source) return `GenReady reads the start of the main pages of your last scan ${ASK_LINE}`;
  const day = source.day ? formatDay(source.day, false) : '';
  switch (source.kind) {
    case 'site_analysis': {
      const pages = plural(source.pages.length, 'main page', 'main pages');
      return `GenReady reads the start of ${pages} from your site analysis of ${day} ${ASK_LINE}`;
    }
    case 'page_report':
      return `GenReady reads the start of your page report of ${day} ${ASK_LINE}`;
    case 'none':
      return 'Scan this site first. GenReady suggests prompts from the text of its pages. You can also add prompts by hand.';
  }
}

/** "69 of 96 answers are in. About 8 minutes left. You can close this page." */
export function progressLine({ done, total, eta }: RunProgress): string {
  const count = `${formatCount(done)} of ${formatCount(total)} answers ${done === 1 ? 'is' : 'are'} in.`;
  const time =
    eta.kind === 'minutes'
      ? `About ${plural(eta.minutes, 'minute', 'minutes')} left.`
      : eta.kind === 'range'
        ? `About ${eta.low} to ${eta.high} minutes left.`
        : 'The other answers are delayed.';
  return `${count} ${time} You can close this page.`;
}

export function promptCountLine(count: number, max: number): string {
  return `${count} of ${max} prompts`;
}

/** "Next check: Wednesday". The server plans in UTC days. */
export function nextCheckLine(isoDay: string): string {
  const weekday = new Date(`${isoDay}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    timeZone: 'UTC',
  });
  return `Next check: ${weekday}`;
}

/** When the next answers come, or why none come. */
export function statusLine(overview: AiVisibilityOverview, verified: boolean): string | null {
  if (!verified) return COPY.verifyFirst;
  if (overview.state === 'draft') {
    const { startLimit } = overview;
    if (startLimit) return COPY.startLimit(startLimit.limit, startLimit.nextStart);
    return overview.capacity === 'waiting' ? COPY.waitingForCapacity : COPY.startsSoon;
  }
  if (overview.capacity === 'delayed') return COPY.nextCheckDelayed;
  return overview.nextCheck ? nextCheckLine(overview.nextCheck) : null;
}

// --- Names and links ----------------------------------------------------------------

/** "BG" as "Bulgaria". The code itself when the browser has no name for it. */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The URL when it is http or https, else null. Sources come from the AI engines. */
export function safeHttpUrl(url: string): string | null {
  try {
    const { protocol, href } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? href : null;
  } catch {
    return null;
  }
}

/** True for the tracked site itself and its subdomains. */
export function isOwnHost(host: string, hostname: string): boolean {
  const own = hostname.toLowerCase().replace(/^www\./, '');
  const other = host.toLowerCase().replace(/^www\./, '');
  return other === own || other.endsWith(`.${own}`);
}

/** "youtube.com/watch": the host and the path of a URL, as link text. Other text stays as it is. */
export function urlLabel(url: string): string {
  try {
    const { host, pathname } = new URL(url);
    return `${host.replace(/^www\./, '')}${pathname.replace(/\/+$/, '')}`;
  } catch {
    return url;
  }
}

// --- Errors -------------------------------------------------------------------------

/** Why there are no suggestions, and what to do. `message` is the text of the server. */
export function setupErrorText(code: string | undefined, message: string): string {
  switch (code) {
    case 'SETUP_IN_PROGRESS':
      return 'GenReady is already writing prompts for this site. Wait 2 minutes, then try again.';
    case 'SCAN_REQUIRED':
      return 'Scan this site first. GenReady writes the prompts from the text of its pages. Then come back and try again.';
    case 'DOMAIN_NOT_VERIFIED':
      return `${COPY.verifyFirst}.`;
    case 'LLM_UNAVAILABLE':
      return 'Prompt suggestions are not available now. Try again later, or add prompts by hand.';
    case 'RATE_LIMITED':
      return message;
    default:
      return 'Could not write the prompt suggestions. Try again in a few minutes, or add prompts by hand.';
  }
}

export interface SaveError {
  /** The part of the form that the message belongs to. */
  field: 'prompts' | 'country' | 'form';
  text: string;
}

export function saveErrorOf(code: string | undefined, message: string): SaveError {
  switch (code) {
    case 'TOO_MANY_BRANDED':
      return {
        field: 'prompts',
        text: `At most ${MAX_BRANDED_PROMPTS} prompts can contain a brand name. Change or delete the others.`,
      };
    case 'INVALID_COUNTRY':
      return {
        field: 'country',
        text: 'Not every AI engine supports this country. Select another one.',
      };
    // The server could not check the country, or could not load the domain. It says which.
    case 'SERVICE_UNAVAILABLE':
    case 'RATE_LIMITED':
      return { field: 'form', text: message };
    default:
      return { field: 'form', text: COPY.saveFailed };
  }
}
