import { describe, expect, it } from 'vitest';
import type { GapKind } from './aiGaps';
import type { BriefContent, BriefView } from './aiGapTypes';
import { PLAN_HEADINGS, planMarkdown, planPlace } from './planText';

const KINDS: GapKind[] = ['article', 'platform', 'own_site', 'listen_thread', 'listen_topic'];

const CONTENT: Record<GapKind, BriefContent> = {
  article: {
    kind: 'article',
    summary: 'A list of meeting tools that AI cites.',
    whyItMatters: 'AI cites this page in 7 answers.',
    listsNow: ['Otter', 'Fireflies'],
    offer: ['A free plan for small teams'],
    pitch: { subject: 'A tool for your list', body: 'Hello,\nPlease look at our tool.' },
  },
  platform: {
    kind: 'platform',
    summary: 'AI cites videos on this platform.',
    whyItMatters: 'AI cites 39 videos.',
    ideas: [
      { title: 'Idea one', points: ['Point A', 'Point B'] },
      { title: 'Idea two', points: ['Point C'] },
      { title: 'Idea three', points: ['Point D'] },
    ],
  },
  own_site: {
    kind: 'own_site',
    summary: 'AI cites the pages of other brands.',
    whyItMatters: 'Your site has no page on this.',
    questions: ['What does it cost?'],
    coveredByOthers: ['A price table'],
    outline: ['What it is', 'What it costs'],
  },
  listen_thread: {
    kind: 'listen_thread',
    summary: 'The author asks for a tool for meeting notes.',
    missing: ['No reply names the price'],
    points: ['Say what a free plan covers.', 'Name one limit.', 'Say how long setup takes.'],
    rulesUrl: 'https://www.reddit.com/r/saas/about/rules',
    norms: ['Answer the question first.', 'Say that you work for the brand.', 'Do not add a link.'],
  },
  listen_topic: {
    kind: 'listen_topic',
    summary: 'People ask how to share meeting notes.',
    whyItMatters: '12 posts this week.',
    questions: ['How do I share notes?'],
    outline: ['Ways to share', 'Limits'],
  },
};

const PLACE_KEY: Record<GapKind, string> = {
  article: 'https://zapier.com/blog/best-meeting-tools',
  platform: 'host:youtube.com',
  own_site: 'https://other.example/pricing',
  listen_thread: 'https://www.reddit.com/r/saas/comments/abc/best_tool',
  listen_topic: 'topic:share-notes',
};

export function viewWith(content: BriefContent, over: Partial<BriefView> = {}): BriefView {
  return {
    id: 'b1',
    placeKey: PLACE_KEY[content.kind],
    kind: content.kind,
    title: 'Best meeting tools',
    prompts: [
      { text: 'best ai meeting assistant', tracked: true },
      { text: 'old prompt', tracked: false },
    ],
    exampleUrls: ['https://example.org/one'],
    content,
    status: 'open',
    resultUrl: null,
    createdAt: '2027-01-02T10:00:00.000Z',
    doneAt: null,
    prove: null,
    ...over,
  };
}
export const view = (kind: GapKind, over: Partial<BriefView> = {}) => viewWith(CONTENT[kind], over);
export { CONTENT, KINDS };

describe('planMarkdown', () => {
  it.each(KINDS)('starts with the title and the kind, with no empty value: %s', (kind) => {
    const md = planMarkdown(view(kind));
    expect(md.startsWith('# Best meeting tools\n')).toBe(true);
    expect(md).toContain(`Kind: ${PLAN_HEADINGS.kindLabel[kind]}`);
    expect(md).not.toMatch(/null|undefined|\[object/);
    expect(md).not.toMatch(/[\u2013\u2014]/);
  });

  it('article: the blocks of the dialog, in its order', () => {
    const md = planMarkdown(view('article'));
    const order = [
      'A list of meeting tools that AI cites.',
      `## ${PLAN_HEADINGS.whyItMatters}`,
      `## ${PLAN_HEADINGS.listsNow}`,
      '- Otter',
      `## ${PLAN_HEADINGS.offer}`,
      `## ${PLAN_HEADINGS.pitchHeading}`,
      `${PLAN_HEADINGS.pitchSubject}: A tool for your list`,
      'Please look at our tool.',
      `## ${PLAN_HEADINGS.examplesHeading}`,
      '- https://example.org/one',
      `## ${PLAN_HEADINGS.promptsHeading}`,
      '- best ai meeting assistant',
    ].map((part) => md.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('platform: each idea has its title and its points', () => {
    const md = planMarkdown(view('platform'));
    expect(md).toContain(`## ${PLAN_HEADINGS.ideasHeading}`);
    expect(md).toContain('### Idea one\n- Point A\n- Point B');
  });

  it('own_site: questions, what other pages cover, outline', () => {
    const md = planMarkdown(view('own_site'));
    expect(md).toContain(`## ${PLAN_HEADINGS.questionsHeading}\n- What does it cost?`);
    expect(md).toContain(`## ${PLAN_HEADINGS.coveredByOthers}\n- A price table`);
    expect(md).toContain(`## ${PLAN_HEADINGS.outlineHeading}\n- What it is\n- What it costs`);
  });

  it('listen_thread: the summary is under its heading, with the rules, and no example links', () => {
    const md = planMarkdown(view('listen_thread'));
    expect(md).toContain(
      `## ${PLAN_HEADINGS.threadAsks}\nThe author asks for a tool for meeting notes.`,
    );
    expect(md).toContain(`## ${PLAN_HEADINGS.repliesMiss}`);
    expect(md).toContain(`## ${PLAN_HEADINGS.replyPoints}`);
    expect(md).toContain(`## ${PLAN_HEADINGS.beforeYouPost}\n- Answer the question first.`);
    expect(md).toContain('https://www.reddit.com/r/saas/about/rules');
    expect(md).not.toContain('https://example.org/one');
    expect(md).toContain(`## ${PLAN_HEADINGS.promptsHeadingListen}`);
  });

  it('listen_thread: no "replies miss" block when the list is empty', () => {
    const content = { ...CONTENT.listen_thread, missing: [] } as BriefContent;
    expect(planMarkdown(viewWith(content))).not.toContain(PLAN_HEADINGS.repliesMiss);
  });

  it('listen_topic: the posts behind the idea have their own heading', () => {
    const md = planMarkdown(view('listen_topic'));
    expect(md).toContain(`## ${PLAN_HEADINGS.topicPostsHeading}\n- https://example.org/one`);
  });

  it('marks a prompt that is not tracked', () => {
    expect(planMarkdown(view('article'))).toContain(`- old prompt (${PLAN_HEADINGS.notTracked})`);
  });

  it('a plan with no title uses the host, then the link of the place', () => {
    expect(planMarkdown(view('platform', { title: null })).startsWith('# youtube.com\n')).toBe(
      true,
    );
    expect(
      planMarkdown(view('article', { title: null })).startsWith(
        '# https://zapier.com/blog/best-meeting-tools\n',
      ),
    ).toBe(true);
    expect(
      planMarkdown(view('listen_topic', { title: null })).startsWith('# Write your own page\n'),
    ).toBe(true);
  });

  it('the place: a host for a platform, a link for a page, nothing for a topic', () => {
    expect(planPlace(view('platform'))).toEqual({ host: 'youtube.com', url: null });
    expect(planPlace(view('article'))).toEqual({
      host: null,
      url: 'https://zapier.com/blog/best-meeting-tools',
    });
    expect(planPlace(view('listen_topic'))).toEqual({ host: null, url: null });
    expect(planMarkdown(view('platform'))).toContain('Place: youtube.com');
    expect(planMarkdown(view('listen_topic'))).not.toContain('Place:');
  });

  it('puts each plan text on one line, so it cannot start a block', () => {
    const content = { ...CONTENT.article, summary: 'Line one\n## Fake heading\n- fake item' };
    const md = planMarkdown(viewWith(content as BriefContent));
    expect(md).toContain('Line one ## Fake heading - fake item');
    expect(md.split('\n').some((line) => line.startsWith('## Fake'))).toBe(false);
  });
});
