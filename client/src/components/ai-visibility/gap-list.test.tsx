// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GapPlace } from '@shared/aiGapTypes';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  render,
  settle,
  stubFetch,
  type Routes,
} from '../search-console/test-utils';
import {
  apiFailure,
  BASE,
  BRIEF_ID,
  briefSummary,
  briefView,
  csrf,
  DOMAIN,
  gapList,
  gapPlace,
  listenThread,
  listenTopic,
  platformContent,
  sentBodies,
} from './test-fixtures';

const { GapList } = await import('./gap-list');

const GAPS = `${BASE}/gaps`;
const BRIEFS = `${BASE}/briefs`;

const youtube = (over: Partial<GapPlace> = {}): GapPlace =>
  gapPlace({
    placeKey: 'host:youtube.com',
    kind: 'platform',
    rank: 1,
    title: null,
    host: 'youtube.com',
    url: null,
    answers: 39,
    ...over,
  });

const ownSite = (over: Partial<GapPlace> = {}): GapPlace =>
  gapPlace({
    placeKey: 'https://heygen.com/',
    kind: 'own_site',
    rank: 5,
    title: 'Visit HeyGen',
    host: 'heygen.com',
    url: 'https://heygen.com/',
    ...over,
  });

async function show(list = gapList(), extra: Routes = {}) {
  const mock = stubFetch({ ...csrf, [GAPS]: ok(list), ...extra });
  await render(<GapList domainId={DOMAIN} />);
  return mock;
}

const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const panel = () => document.querySelector('[role="tabpanel"]');
const cards = () => [...document.querySelectorAll('[role="tabpanel"] ol > li')];

async function press(el: Element, key: string) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

afterEach(cleanup);

describe('GapList: the section', () => {
  it('names the section from the point of view of the user and counts plans', async () => {
    await show();
    expect(document.querySelector('h3')?.textContent).toBe('Where to add your site');
    expect(pageText()).toContain('AI answers for your prompts cite these places.');
    expect(pageText()).toContain('3 of 4 plans left in December');
  });

  it('shows the empty text when there are no places', async () => {
    await show(gapList({ places: [] }));
    expect(pageText()).toContain('No places yet. The list fills after the first week of answers.');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('[role="tablist"]')).toBeNull();
  });
});

describe('GapList: tabs', () => {
  const list = () =>
    gapList({
      places: [
        gapPlace({ rank: 2 }),
        youtube({ rank: 1 }),
        ownSite({ rank: 3 }),
        gapPlace({
          rank: 4,
          placeKey: 'https://b.example/top',
          title: 'Top tools',
          host: 'b.example',
        }),
      ],
    });

  it('shows one tab for each action, Post here first, with the count of places', async () => {
    await show(list());
    expect(tabs().map((t) => t.textContent)).toEqual([
      'Post here1',
      'Ask to be listed2',
      'Write your own page1',
    ]);
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    expect(panel()?.getAttribute('aria-labelledby')).toBe(tabs()[0].id);
    expect(pageText()).toContain(
      'Platforms that AI cites. Post content here that answers your prompts.',
    );
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain('YouTube');
  });

  it('a click on a tab shows its places, numbered from 1 in rank order', async () => {
    await show(list());
    await click(tabs()[1]);
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(tabs()[0].getAttribute('aria-selected')).toBe('false');
    expect(cards().map((c) => c.querySelector('[data-num]')?.textContent)).toEqual(['1', '2']);
    expect(cards()[0].textContent).toContain('The best AI tools');
    expect(cards()[1].textContent).toContain('Top tools');
    expect(pageText()).toContain('Ask the author to add your brand.');
  });

  it('opens on the first tab that has places', async () => {
    await show(gapList({ places: [gapPlace()] }));
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(cards()).toHaveLength(1);
  });

  it('an empty tab says so', async () => {
    await show(gapList({ places: [gapPlace()] }));
    await click(tabs()[0]);
    expect(cards()).toHaveLength(0);
    expect(panel()?.textContent).toContain('No places of this kind this week.');
  });

  it('the arrow keys, Home and End move between the tabs', async () => {
    await show(list());
    // Only the selected tab is in the tab order.
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
    await press(tabs()[0], 'ArrowRight');
    expect(tabs()[1].getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabs()[1]);
    await press(tabs()[1], 'End');
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
    await press(tabs()[2], 'ArrowRight');
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    await press(tabs()[0], 'ArrowLeft');
    expect(tabs()[2].getAttribute('aria-selected')).toBe('true');
    await press(tabs()[2], 'Home');
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
  });
});

describe('GapList: the card', () => {
  it('shows the name, the cited line and 3 prompts, and shows the rest on request', async () => {
    await show(
      gapList({
        places: [gapPlace({ answers: 1, prompts: ['p1', 'p2', 'p3', 'p4', 'p5'] })],
      }),
    );
    const [card] = cards();
    expect(card.textContent).toContain('The best AI tools');
    expect(card.textContent).toContain(
      'AI cited it in 1 answer, for 5 of your prompts, in the last 4 weeks',
    );
    expect(card.textContent).toContain('p3');
    expect(card.textContent).not.toContain('p4');
    const more = buttonByName('+2 more prompts')!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await click(more);
    expect(card.textContent).toContain('p5');
    const fewer = buttonByName('Show fewer prompts')!;
    expect(fewer.getAttribute('aria-expanded')).toBe('true');
    await click(fewer);
    expect(card.textContent).not.toContain('p4');
  });

  it('a platform card shows all its links with their titles, never in a collapsed part', async () => {
    const urls = [1, 2, 3, 4].map((n) => `https://www.youtube.com/watch?v=${n}`);
    await show(
      gapList({
        places: [
          youtube({
            examples: [
              { url: urls[0], title: 'Edit a video with AI - YouTube' },
              { url: urls[1], title: null },
              { url: urls[2], title: 'YouTube' },
              { url: urls[3], title: 'Best AI editors' },
              { url: 'javascript:alert(1)', title: 'Bad' },
            ],
          }),
        ],
      }),
    );
    const [card] = cards();
    expect(card.querySelector('details')).toBeNull();
    expect(card.textContent).toContain('AI cites these videos on YouTube');
    const links = [...card.querySelectorAll<HTMLAnchorElement>('a')];
    expect(links.map((a) => a.textContent)).toEqual([
      'Edit a video with AI',
      'youtube.com/watch?v=2',
      'youtube.com/watch?v=3',
      'Best AI editors',
    ]);
    for (const a of links) {
      expect(a.rel).toBe('noopener noreferrer nofollow');
      expect(a.target).toBe('_blank');
    }
    // A titled link also shows its address, so two videos never look the same.
    expect(card.textContent).toContain('youtube.com/watch?v=1');
    // An unsafe URL is not a link and never becomes an href.
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it('a page card links the page with its title and address', async () => {
    await show(gapList({ places: [gapPlace()] }));
    const [card] = cards();
    expect(card.textContent).toContain('The list that AI cites');
    const link = card.querySelector<HTMLAnchorElement>('a')!;
    expect(link.textContent).toBe('The best AI tools');
    expect(link.href).toBe('https://zapier.com/blog/best-ai-tools');
    expect(card.textContent).toContain('zapier.com/blog/best-ai-tools');
  });

  it('a page of another brand with link text for a title shows the host', async () => {
    await show(gapList({ places: [ownSite()] }));
    const [card] = cards();
    expect(card.querySelector('[data-name]')?.textContent).toBe('heygen.com');
    expect(card.textContent).toContain('The page of the other brand');
    expect(card.textContent).not.toContain('Visit HeyGen');
  });
});

describe('GapList: the button', () => {
  it('names what the user gets, as a secondary button', async () => {
    await show(
      gapList({
        places: [
          youtube(),
          youtube({ rank: 2, placeKey: 'host:reddit.com', host: 'reddit.com' }),
          gapPlace({ rank: 3 }),
          ownSite({ rank: 4 }),
        ],
      }),
    );
    const names = async (tab: number) => {
      await click(tabs()[tab]);
      return cards().map((c) => c.querySelector('button')?.textContent);
    };
    expect(await names(0)).toEqual(['Get 3 video ideas', 'Get 3 post ideas']);
    expect(await names(1)).toEqual(['Get a pitch email']);
    expect(await names(2)).toEqual(['Get a page outline']);
    const button = buttonByName('Get a page outline')!;
    expect(button.className).toContain('border');
    expect(button.className).not.toContain('bg-blue-600');
  });

  it('is disabled with the reason at 0 left', async () => {
    await show(gapList({ briefsLeft: 0 }));
    const button = buttonByName('Get a pitch email');
    expect(button?.disabled).toBe(true);
    const reason = document.getElementById(button!.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe(
      'You used 4 plans for this site this month. The count starts again next month.',
    );
    expect(pageText()).toContain('0 of 4 plans left in December');
  });

  it('shows no number and stops nothing without a limit (a self-hosted copy)', async () => {
    await show(gapList({ briefsLeft: null }));
    expect(buttonByName('Get a pitch email')?.disabled).toBe(false);
    expect(pageText()).not.toMatch(/plans left|this month|null/);
  });

  it('a place with a plan shows its status and the open button in place of the button', async () => {
    await show(gapList({ places: [gapPlace({ brief: { id: BRIEF_ID, status: 'open' } })] }), {
      [`${BRIEFS}/${BRIEF_ID}`]: ok(briefView()),
    });
    expect(buttonByName('Get a pitch email')).toBeUndefined();
    expect(cards()[0].textContent).toContain('Plan ready');
    await click(buttonByName('Open the pitch email'));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('sends the place key and opens the plan', async () => {
    const mock = await show(gapList({ places: [youtube()] }), {
      [BRIEFS]: ok(briefView({ content: platformContent, placeKey: 'host:youtube.com' })),
      [`${BRIEFS}/${BRIEF_ID}`]: ok(briefView({ content: platformContent })),
    });
    await click(buttonByName('Get 3 video ideas'));
    expect(sentBodies(mock, BRIEFS)).toEqual([{ placeKey: 'host:youtube.com' }]);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(pageText()).toContain('Idea 1');
  });

  it('disables every button while one plan is written', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      if (path === '/api/csrf-token') return json({ csrfToken: 'token' });
      if (init?.method === 'POST') {
        await gate;
        return json(
          apiFailure(502, 'BRIEF_FAILED', 'Could not write the plan. It does not count.').body,
          502,
        );
      }
      return json({
        data: gapList({
          places: [gapPlace(), gapPlace({ rank: 2, placeKey: 'https://b.com/x', host: 'b.com' })],
        }),
      });
    });
    vi.stubGlobal('fetch', mock);
    await render(<GapList domainId={DOMAIN} />);
    const [first] = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent === 'Get a pitch email',
    );
    await click(first);
    const buttons = cards().map((c) => c.querySelector('button')!);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(buttons[0].textContent).toBe('Writing...');
    expect(pageText()).toContain('GenReady is writing your plan.');
    release?.();
    await settle();
    // The server message of a failed write is shown, and the buttons work again.
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not write the plan. It does not count.',
    );
    expect((buttonByName('Get a pitch email') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('GapList: your plans', () => {
  const doneBrief = briefSummary({ status: 'done' });
  const closedBrief = briefSummary({
    id: '99999999-9999-4999-8999-999999999999',
    placeKey: 'host:youtube.com',
    kind: 'platform',
    title: null,
    host: 'youtube.com',
    status: 'closed',
  });

  it('shows no part when the site has no plans', async () => {
    await show(gapList({ briefs: [] }));
    expect(pageText()).not.toContain('Your plans');
  });

  it('lists the plans under the list with the place, the action and the status', async () => {
    // The place of the plans left the top 20: the list is empty, the plans stay.
    await show(gapList({ places: [], briefs: [doneBrief, closedBrief] }));
    const part = document.querySelector('[aria-labelledby="aiv-briefs-heading"]');
    expect(part?.querySelector('h3')?.textContent).toBe('Your plans');
    const rows = [...(part?.querySelectorAll('li') ?? [])];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('The best AI tools');
    expect(rows[0].textContent).toContain('Ask to be listed');
    expect(rows[0].textContent).toContain('Done');
    expect(rows[0].querySelector('button')?.textContent).toBe('Open the pitch email');
    expect(rows[1].textContent).toContain('YouTube');
    expect(rows[1].textContent).toContain('Post here');
    expect(rows[1].textContent).toContain('Closed');
    expect(rows[1].querySelector('button')?.textContent).toBe('Open the ideas');
    expect(pageText()).toContain('No places yet.');
  });

  it('the open button opens the plan of a place that is not in the list', async () => {
    await show(gapList({ places: [], briefs: [closedBrief] }), {
      [`${BRIEFS}/${closedBrief.id}`]: ok(
        briefView({
          id: closedBrief.id,
          content: platformContent,
          status: 'closed',
          placeKey: 'host:youtube.com',
        }),
      ),
    });
    await click(buttonByName('Open the ideas'));
    await settle();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('YouTube');
    expect(dialog?.textContent).toContain('Closed');
    expect(dialog?.textContent).toContain('Videos that explain AI tools.');
  });
});

describe('GapList: Listen cards', () => {
  const list = () =>
    gapList({
      places: [
        youtube({ rank: 1 }),
        gapPlace({
          placeKey: 'host:quora.com',
          kind: 'platform',
          rank: 2,
          title: null,
          host: 'quora.com',
          url: null,
        }),
        listenThread({ rank: 3 }),
        listenTopic({ rank: 4 }),
      ],
    });

  it('counts a thread in Post here and a topic in Write your own page', async () => {
    await show(list());
    expect(tabs().map((t) => t.textContent)).toEqual([
      'Post here3',
      'Ask to be listed0',
      'Write your own page1',
    ]);
  });

  it('shows the Listen cards first in their tab, with New this week', async () => {
    await show(list());
    expect(cards()).toHaveLength(3);
    expect(cards()[0].querySelector('[data-name]')?.textContent).toBe(
      'How do I see if AI names my brand?',
    );
    expect(cards()[0].textContent).toContain('New this week');
    expect(cards()[0].querySelector('[data-num]')?.textContent).toBe('1');
    expect(cards()[1].textContent).toContain('YouTube');
    expect(cards()[1].textContent).not.toContain('New this week');
  });

  it('a thread card shows the subreddit, the age, the note and the reply button', async () => {
    await show(list());
    const text = cards()[0].textContent ?? '';
    expect(text).toContain('r/saas · 3 days ago');
    expect(text).toContain('Asks for a tool that works for small sites.');
    expect(text).not.toContain('AI cited it in');
    expect(buttonByName('Get reply points')).toBeDefined();
  });

  it('a thread card links its thread', async () => {
    await show(list());
    const links = [...cards()[0].querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('https://www.reddit.com/r/saas/comments/abc123/how_do_i_track_ai/');
  });

  it('a thread that AI cites has its own label and the 3b count', async () => {
    await show(gapList({ places: [listenThread({ answers: 4 })] }));
    const text = cards()[0].textContent ?? '';
    expect(text).toContain('AI cites this thread');
    expect(text).not.toContain('New this week');
    expect(text).toContain('AI cited it in 4 answers');
  });

  it('an X card shows X and its age', async () => {
    await show(
      gapList({
        places: [
          listenThread({
            listen: {
              source: 'x',
              community: null,
              postedAt: new Date(Date.now() - 86_400_000).toISOString(),
            },
          }),
        ],
      }),
    );
    expect(cards()[0].textContent).toContain('X · 1 day ago');
  });

  it('a topic card shows the question, the post links and never a link to its place', async () => {
    await show(list());
    await click(tabs()[2]);
    const card = cards()[0];
    expect(card.querySelector('[data-name]')?.textContent).toBe('Picking an AI citation tracker');
    expect(card.textContent).toContain('New this week');
    expect(card.textContent).toContain('Which tracker should a small team pick?');
    expect(buttonByName('Get a page outline')).toBeDefined();
    const hrefs = [...card.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://www.reddit.com/r/seo/comments/zzz999/which_tracker/']);
    expect(hrefs.some((h) => h?.startsWith('topic:'))).toBe(false);
  });

  it('a list without Listen cards shows no label', async () => {
    await show(gapList({ places: [youtube(), gapPlace()] }));
    expect(pageText()).not.toContain('New this week');
    expect(pageText()).not.toContain('AI cites this thread');
    expect(cards()[0].textContent).toContain('AI cited it in 39 answers');
  });
});

describe('GapList: link classes', () => {
  it('a titled link breaks at words and a bare address breaks anywhere', async () => {
    await show(
      gapList({
        places: [
          youtube({
            examples: [
              { url: 'https://youtube.com/watch?v=abc', title: null },
              { url: 'https://youtube.com/watch?v=def', title: 'A very long title of a video' },
            ],
          }),
        ],
      }),
    );
    const [bare, titled] = [...document.querySelectorAll('[role="tabpanel"] a')];
    expect(titled.className).toContain('break-words');
    expect(titled.className).not.toContain('break-all');
    expect(titled.className).not.toContain('overflow-wrap:anywhere');
    expect(bare.className).toContain('[overflow-wrap:anywhere]');
    expect(bare.className).not.toContain('break-all');
  });
});
