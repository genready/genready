/**
 * A plan of "Where to add your site" as text: the Markdown of the plan, for a person or an AI
 * that is not GenReady. Pure: no window, no request. The app, the API and the WordPress plugin
 * use the same text.
 *
 * Every string of a plan comes from an AI model or from a public web page, so it is data:
 * it goes on one line and cannot start a block of its own.
 */
import type { GapKind } from './aiGaps';
import type { BriefContent, BriefView } from './aiGapTypes';

/** What the text needs to know about the customer's site. */
export interface PlanSite {
  hostname: string;
  brandNames: string[];
}

/** The headings of a plan. The plan dialog of the app shows the same ones. */
export const PLAN_HEADINGS = {
  promptsHeading: 'Prompts that cite it',
  promptsHeadingListen: 'Your prompts for this',
  topicPostsHeading: 'Posts behind this idea',
  threadAsks: 'What the thread asks',
  repliesMiss: 'What the replies miss',
  replyPoints: 'Points you can make (pick 1 or 2)',
  beforeYouPost: 'Before you post',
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
  kindLabel: {
    platform: 'Post here',
    article: 'Ask to be listed',
    own_site: 'Write your own page',
    listen_thread: 'Post here',
    listen_topic: 'Write your own page',
  } satisfies Record<GapKind, string>,
} as const;

const PLATFORM_PREFIX = 'host:';
const RULES_LABEL = 'Rules of the community';

/** Where the plan is for: a host for a platform, a link for a page or a thread, nothing for a topic. */
export function planPlace(view: BriefView): { host: string | null; url: string | null } {
  if (view.placeKey.startsWith(PLATFORM_PREFIX)) {
    return { host: view.placeKey.slice(PLATFORM_PREFIX.length), url: null };
  }
  if (view.kind === 'listen_topic') return { host: null, url: null };
  return { host: null, url: view.placeKey };
}

/** A plan text on one line: it cannot start a heading or a list of its own. */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

const bullets = (list: readonly string[]): string[] => list.map((item) => `- ${oneLine(item)}`);

const block = (heading: string, lines: readonly string[]): string =>
  [`## ${heading}`, ...lines].join('\n');

/** The email keeps its lines. As a quote, no line of it starts a block. */
function pitchLines(pitch: { subject: string; body: string }): string[] {
  return [
    `${PLAN_HEADINGS.pitchSubject}: ${oneLine(pitch.subject)}`,
    '',
    ...pitch.body.split(/\r?\n/).map((line) => `> ${oneLine(line)}`),
  ];
}

/** The blocks of a plan by kind, in the order of the plan dialog. */
function blocksOf(content: BriefContent): string[] {
  const H = PLAN_HEADINGS;
  switch (content.kind) {
    case 'article':
      return [
        block(H.whyItMatters, [oneLine(content.whyItMatters)]),
        block(H.listsNow, bullets(content.listsNow)),
        block(H.offer, bullets(content.offer)),
        block(H.pitchHeading, pitchLines(content.pitch)),
      ];
    case 'platform':
      return [
        block(H.whyItMatters, [oneLine(content.whyItMatters)]),
        `## ${H.ideasHeading}`,
        ...content.ideas.map((idea) =>
          [`### ${oneLine(idea.title)}`, ...bullets(idea.points)].join('\n'),
        ),
      ];
    case 'listen_thread':
      return [
        block(H.threadAsks, [oneLine(content.summary)]),
        ...(content.missing.length > 0 ? [block(H.repliesMiss, bullets(content.missing))] : []),
        block(H.replyPoints, bullets(content.points)),
        block(H.beforeYouPost, [
          ...bullets(content.norms),
          ...(content.rulesUrl ? [`- ${RULES_LABEL}: ${oneLine(content.rulesUrl)}`] : []),
        ]),
      ];
    case 'listen_topic':
      return [
        block(H.whyItMatters, [oneLine(content.whyItMatters)]),
        block(H.questionsHeading, bullets(content.questions)),
        block(H.outlineHeading, bullets(content.outline)),
      ];
    case 'own_site':
      return [
        block(H.whyItMatters, [oneLine(content.whyItMatters)]),
        block(H.questionsHeading, bullets(content.questions)),
        block(H.coveredByOthers, bullets(content.coveredByOthers)),
        block(H.outlineHeading, bullets(content.outline)),
      ];
  }
}

/** The plan as Markdown: title, kind, place, then the blocks of the plan dialog in its order. */
export function planMarkdown(view: BriefView): string {
  const H = PLAN_HEADINGS;
  const { host, url } = planPlace(view);
  const place = url ?? host;
  const reply = view.content.kind === 'listen_thread';
  const listen = reply || view.content.kind === 'listen_topic';
  const title = view.title ?? place ?? H.kindLabel[view.kind];

  const head = [`Kind: ${H.kindLabel[view.kind]}`, ...(place ? [`Place: ${oneLine(place)}`] : [])];
  const parts = [
    `# ${oneLine(title)}`,
    head.join('\n'),
    // A reply plan shows its summary under its own heading.
    ...(reply ? [] : [oneLine(view.content.summary)]),
    ...blocksOf(view.content),
    ...(!reply && view.exampleUrls.length > 0
      ? [block(listen ? H.topicPostsHeading : H.examplesHeading, bullets(view.exampleUrls))]
      : []),
    ...(view.prompts.length > 0
      ? [
          block(
            listen ? H.promptsHeadingListen : H.promptsHeading,
            view.prompts.map(
              (prompt) => `- ${oneLine(prompt.text)}${prompt.tracked ? '' : ` (${H.notTracked})`}`,
            ),
          ),
        ]
      : []),
  ];
  return parts.join('\n\n');
}
