// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  platformContent,
  sentBodies,
} from './test-fixtures';

const { GapList } = await import('./gap-list');

const GAPS = `${BASE}/gaps`;
const BRIEFS = `${BASE}/briefs`;

async function show(list = gapList(), extra: Routes = {}) {
  const mock = stubFetch({ ...csrf, [GAPS]: ok(list), ...extra });
  await render(<GapList domainId={DOMAIN} />);
  return mock;
}

afterEach(cleanup);

describe('GapList', () => {
  it('shows the empty text when there are no places', async () => {
    await show(gapList({ places: [] }));
    expect(pageText()).toContain('No gaps yet. The list fills after the first week of answers.');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('ol')).toBeNull();
  });

  it('shows the rank, place, kind word and cited-in line', async () => {
    await show(
      gapList({
        places: [
          gapPlace({ rank: 1 }),
          gapPlace({
            rank: 2,
            placeKey: 'https://magichour.ai/how-to',
            kind: 'own_site',
            title: 'How to make a video',
            host: 'magichour.ai',
            url: 'https://magichour.ai/how-to',
            answers: 1,
            prompts: ['p1', 'p2', 'p3', 'p4', 'p5'],
          }),
        ],
      }),
    );
    const items = [...document.querySelectorAll('ol > li')];
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('1');
    expect(items[0].textContent).toContain('The best AI tools');
    expect(items[0].textContent).toContain('zapier.com');
    expect(items[0].textContent).toContain('Article');
    expect(items[0].textContent).toContain('Cited in 7 answers in 4 weeks');
    expect(items[1].textContent).toContain('Your site');
    expect(items[1].textContent).toContain('Cited in 1 answer in 4 weeks');
    // Up to 3 prompts, then the rest as a count.
    expect(items[1].textContent).toContain('p3');
    expect(items[1].textContent).not.toContain('p4');
    expect(items[1].textContent).toContain('+2 more');
    expect(pageText()).toContain('Where AI looks');
    expect(pageText()).toContain('3 of 4 briefs left in December');
  });

  it('a platform row lists its 5 examples', async () => {
    const examples = [1, 2, 3, 4, 5].map((n) => `https://www.youtube.com/watch?v=${n}`);
    await show(
      gapList({
        places: [
          gapPlace({
            placeKey: 'host:youtube.com',
            kind: 'platform',
            title: null,
            host: 'youtube.com',
            url: null,
            exampleUrls: [...examples.slice(0, 4), 'javascript:alert(1)'],
          }),
        ],
      }),
    );
    expect(document.querySelectorAll('ol > li')[0].textContent).toContain('Platform');
    const links = [...document.querySelectorAll<HTMLAnchorElement>('ol a')];
    expect(links).toHaveLength(4);
    for (const a of links) {
      expect(a.rel).toBe('noopener noreferrer nofollow');
      expect(a.target).toBe('_blank');
    }
    expect(links[0].textContent).toBe('youtube.com/watch');
    // An unsafe URL is not a link and never becomes an href.
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
    expect(pageText()).toContain('javascript:alert(1)');
  });

  it('Make a brief is disabled with the reason at 0 left', async () => {
    await show(gapList({ briefsLeft: 0 }));
    const button = buttonByName('Make a brief');
    expect(button?.disabled).toBe(true);
    const reason = document.getElementById(button!.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toMatch(/4 briefs/);
    expect(pageText()).toContain('0 of 4 briefs left in December');
  });

  it('a place with a brief shows its status in place of the button', async () => {
    await show(gapList({ places: [gapPlace({ brief: { id: BRIEF_ID, status: 'done' } })] }), {
      [`${BRIEFS}/${BRIEF_ID}`]: ok(briefView()),
    });
    expect(buttonByName('Make a brief')).toBeUndefined();
    expect(document.querySelector('ol > li')?.textContent).toContain('Done');
    expect(buttonByName('View brief')).toBeDefined();
  });

  it('Make a brief sends the place key and opens the brief', async () => {
    const place = gapPlace({
      placeKey: 'host:youtube.com',
      kind: 'platform',
      host: 'youtube.com',
      title: null,
      url: null,
    });
    const mock = await show(gapList({ places: [place] }), {
      [BRIEFS]: ok(briefView({ content: platformContent, placeKey: 'host:youtube.com' })),
      [`${BRIEFS}/${BRIEF_ID}`]: ok(briefView({ content: platformContent })),
    });
    await click(buttonByName('Make a brief'));
    expect(sentBodies(mock, BRIEFS)).toEqual([{ placeKey: 'host:youtube.com' }]);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(pageText()).toContain('Idea 1');
  });

  it('disables every Make a brief button while one brief is written', async () => {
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
          apiFailure(502, 'BRIEF_FAILED', 'Could not write the brief. It does not count.').body,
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
      (b) => b.textContent === 'Make a brief',
    );
    await click(first);
    const buttons = [...document.querySelectorAll('ol button')] as HTMLButtonElement[];
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(pageText()).toContain('Writing the brief...');
    release?.();
    await settle();
    // The server message of a failed write is shown, and the buttons work again.
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not write the brief. It does not count.',
    );
    expect((buttonByName('Make a brief') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('GapList: your briefs', () => {
  const doneBrief = briefSummary({ status: 'done' });
  const closedBrief = briefSummary({
    id: '99999999-9999-4999-8999-999999999999',
    placeKey: 'host:youtube.com',
    kind: 'platform',
    title: null,
    host: 'youtube.com',
    status: 'closed',
  });

  it('shows no part when the site has no briefs', async () => {
    await show(gapList({ briefs: [] }));
    expect(pageText()).not.toContain('Your briefs');
  });

  it('lists the briefs under the list with the place, the kind and the status', async () => {
    // The place of the briefs left the top 20: the list is empty, the briefs stay.
    await show(gapList({ places: [], briefs: [doneBrief, closedBrief] }));
    const part = document.querySelector('[aria-labelledby="aiv-briefs-heading"]');
    expect(part?.querySelector('h3')?.textContent).toBe('Your briefs');
    const rows = [...(part?.querySelectorAll('li') ?? [])];
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('The best AI tools');
    expect(rows[0].textContent).toContain('Article');
    expect(rows[0].textContent).toContain('Done');
    expect(rows[1].textContent).toContain('youtube.com');
    expect(rows[1].textContent).toContain('Platform');
    expect(rows[1].textContent).toContain('Closed');
    expect(pageText()).toContain('No gaps yet.');
  });

  it('View brief opens the brief dialog of a place that is not in the list', async () => {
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
    await click(buttonByName('View brief'));
    await settle();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('youtube.com');
    expect(dialog?.textContent).toContain('Closed');
    expect(dialog?.textContent).toContain('Videos that explain AI tools.');
  });
});

describe('GapList: link classes', () => {
  it('a titled link breaks at words and a bare URL breaks anywhere', async () => {
    await show(
      gapList({
        places: [
          gapPlace({ title: 'A very long title of a page' }),
          gapPlace({
            rank: 2,
            placeKey: 'host:youtube.com',
            kind: 'platform',
            title: null,
            host: 'youtube.com',
            url: null,
            exampleUrls: ['https://youtube.com/watch?v=abc'],
          }),
        ],
      }),
    );
    const titled = [...document.querySelectorAll('a')].find((a) =>
      a.textContent?.includes('A very long title'),
    );
    expect(titled?.className).toContain('break-words');
    expect(titled?.className).not.toContain('break-all');
    expect(titled?.className).not.toContain('overflow-wrap:anywhere');
    const bare = [...document.querySelectorAll('a')].find((a) =>
      a.textContent?.includes('youtube.com/watch'),
    );
    expect(bare?.className).toContain('[overflow-wrap:anywhere]');
    expect(bare?.className).not.toContain('break-all');
  });
});
