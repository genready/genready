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
  articleContent,
  BASE,
  BRIEF_ID,
  briefView,
  csrf,
  DOMAIN,
  field,
  gapPlace,
  listenThread,
  listenThreadContent,
  listenTopic,
  listenTopicContent,
  ownSiteContent,
  platformContent,
  prove,
  sentBodies,
  setValue,
} from './test-fixtures';
import type { BriefView } from '@shared/aiGapTypes';
import { pitchMailto } from '@shared/planText';
import { COPY } from '@/lib/ai-visibility';

const { BriefDialog } = await import('./brief-dialog');

const BRIEF = `${BASE}/briefs/${BRIEF_ID}`;
const onClose = vi.fn();

async function show(view: BriefView, extra: Routes = {}, place = gapPlace()) {
  const mock = stubFetch({ ...csrf, [BRIEF]: ok(view), ...extra });
  await render(
    <BriefDialog domainId={DOMAIN} briefId={BRIEF_ID} place={place} onClose={onClose} />,
  );
  return mock;
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, 'clipboard');
});

describe('BriefDialog: the brief', () => {
  it('has a title and shows the content of an article brief', async () => {
    await show(briefView());
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.querySelector('h2')?.textContent).toBe('The best AI tools');
    expect(pageText()).toContain('A list of tools by Zapier.');
    expect(pageText()).toContain('Tool B');
    expect(pageText()).toContain('Your benchmark data');
  });

  it('an article brief shows the pitch and copies it', async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    await show(briefView());
    expect(pageText()).toContain('A fact for your list');
    expect(pageText()).toContain('Your page lists 9 tools.');
    await click(buttonByName('Copy the email'));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]).toEqual([
      'Subject: A fact for your list\n\nHello Sam,\nYour page lists 9 tools.',
    ]);
    expect(pageText()).toContain('Copied');
  });

  it('does not say Copied when the clipboard fails', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    await show(briefView());
    await click(buttonByName('Copy the email'));
    expect(pageText()).not.toContain('Copied');
    // The text stays on the page, so the user can select it.
    expect(pageText()).toContain('Your page lists 9 tools.');
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/Select the text/);
  });

  it('does not fail when the browser has no clipboard', async () => {
    await show(briefView());
    await click(buttonByName('Copy the email'));
    expect(pageText()).not.toContain('Copied');
  });

  it('shows a platform brief with 3 ideas and its examples', async () => {
    await show(
      briefView({
        content: platformContent,
        exampleUrls: ['https://youtube.com/watch?v=1', 'javascript:alert(1)'],
      }),
      {},
      gapPlace({
        placeKey: 'host:youtube.com',
        kind: 'platform',
        title: null,
        host: 'youtube.com',
        url: null,
      }),
    );
    expect(pageText()).toContain('Idea 3');
    expect(pageText()).toContain('Point 2b');
    expect(document.querySelectorAll('a[href^="https://youtube.com"]')).toHaveLength(1);
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it('shows an own-site brief', async () => {
    await show(briefView({ content: ownSiteContent }));
    expect(pageText()).toContain('How do I start?');
    expect(pageText()).toContain('Pricing table');
    expect(pageText()).toContain('Steps');
  });

  it('marks a prompt that the user deleted', async () => {
    await show(briefView({ prompts: [{ text: 'old prompt', tracked: false }] }));
    expect(pageText()).toContain('old prompt');
    expect(pageText()).toContain('No longer tracked');
  });

  it('model text with HTML shows as text', async () => {
    const content = {
      ...articleContent,
      summary: '<b>x</b> and <img src=x onerror=alert(1)>',
      pitch: { subject: '<i>s</i>', body: '<script>alert(1)</script>' },
    };
    await show(briefView({ content, title: '<b>t</b>' }), {}, gapPlace({ title: '<b>t</b>' }));
    expect(pageText()).toContain('<b>x</b> and <img src=x onerror=alert(1)>');
    expect(pageText()).toContain('<script>alert(1)</script>');
    expect(document.querySelector('[role="dialog"] b')).toBeNull();
    expect(document.querySelector('[role="dialog"] img')).toBeNull();
    expect(document.querySelector('[role="dialog"] script')).toBeNull();
  });

  it('shows a load error with a retry', async () => {
    await show(briefView(), { [BRIEF]: apiFailure(500, 'INTERNAL_ERROR') });
    expect(pageText()).toContain('Could not load');
    expect(buttonByName('Try again')).toBeDefined();
  });
});

describe('BriefDialog: done and dismiss', () => {
  const platformPlace = gapPlace({
    placeKey: 'host:youtube.com',
    kind: 'platform',
    title: null,
    host: 'youtube.com',
    url: null,
  });
  const done = briefView({ status: 'done', doneAt: '2026-12-18T12:00:00Z', prove: prove() });

  it('I did it on a platform brief needs a link', async () => {
    const mock = await show(
      briefView({ content: platformContent }),
      { [BRIEF]: ok(briefView({ content: platformContent })) },
      platformPlace,
    );
    await click(buttonByName('I did it'));
    const input = field('Link to your post or video');
    expect(input.required).toBe(true);
    const submit = buttonByName('Mark as done') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await setValue(input, 'https://youtube.com/watch?v=mine');
    expect(submit.disabled).toBe(false);
    await click(submit);
    expect(sentBodies(mock, BRIEF)).toEqual([
      { action: 'done', resultUrl: 'https://youtube.com/watch?v=mine' },
    ]);
  });

  it('an article brief can be done without a link', async () => {
    const mock = await show(briefView());
    await click(buttonByName('I did it'));
    expect(field('Link (optional)').required).toBe(false);
    await click(buttonByName('Mark as done'));
    expect(sentBodies(mock, BRIEF)).toEqual([{ action: 'done' }]);
  });

  it('shows the message of the server under the link', async () => {
    const mock = await show(briefView({ content: ownSiteContent }));
    await click(buttonByName('I did it'));
    await setValue(field('Link to the new page'), 'ftp://x');
    const fallback = mock.getMockImplementation()!;
    mock.mockImplementation(async (input, init) =>
      init?.method !== 'PATCH'
        ? fallback(input, init)
        : new Response(
            JSON.stringify(
              apiFailure(400, 'INVALID_URL', 'The link must start with http:// or https://.').body,
            ),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
    );
    await click(buttonByName('Mark as done'));
    const input = field('Link to the new page');
    const message = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(message?.textContent).toBe('The link must start with http:// or https://.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('Dismiss sends the action', async () => {
    const mock = await show(briefView());
    await click(buttonByName('Dismiss'));
    expect(sentBodies(mock, BRIEF)).toEqual([{ action: 'dismiss' }]);
  });

  it('a done brief has no actions and shows Prove', async () => {
    await show(done);
    expect(buttonByName('I did it')).toBeUndefined();
    expect(buttonByName('Dismiss')).toBeUndefined();
    expect(pageText()).toContain('The place names you');
    expect(pageText()).toContain('AI names you');
  });
});

describe('BriefDialog: Prove', () => {
  const base = { status: 'done' as const, doneAt: '2026-12-18T12:00:00Z' };
  const signal = (state: NonNullable<BriefView['prove']>['signal1']['state'], extra = {}) =>
    briefView({
      ...base,
      prove: prove({
        signal1: { state, checkedOn: '2026-12-20', impressions: null, score: null, ...extra },
      }),
    });

  it('signal 1 waiting is neutral text', async () => {
    await show(signal('waiting'));
    expect(pageText()).toContain('First check within a week');
  });

  it('signal 1 unreadable shows the grey text, never an error colour', async () => {
    await show(signal('unreadable'));
    const el = [...document.querySelectorAll('[data-signal="1"] *')].find(
      (e) => e.children.length === 0 && e.textContent === 'Could not read the page',
    );
    expect(el).toBeDefined();
    const classes = (el!.closest('[data-state]') ?? el!).className + ' ' + el!.className;
    expect(classes).toMatch(/slate/);
    expect(classes).not.toMatch(/red|rose|orange|amber/);
    expect(document.querySelector('[data-signal="1"] [role="alert"]')).toBeNull();
  });

  it.each([
    ['live', 'Live'],
    ['named', 'Names you'],
    ['not_named', 'Does not name you yet'],
  ] as const)('signal 1 %s reads %s', async (state, text) => {
    await show(signal(state));
    expect(document.querySelector('[data-signal="1"]')?.textContent).toContain(text);
  });

  it('shows the Search Console impressions of an own-site page', async () => {
    await show(
      briefView({
        ...base,
        content: ownSiteContent,
        prove: prove({
          signal1: { state: 'live', checkedOn: '2026-12-20', impressions: 1234, score: null },
        }),
      }),
    );
    expect(pageText()).toContain('1,234 Search Console impressions');
  });

  it('signal 2 shows the share of answers that cite the site, and none for a null share', async () => {
    await show(
      briefView({
        ...base,
        prove: prove({
          signal2: {
            before: { answers: 40, mentionedPct: 10, citedPct: 5 },
            after: { answers: 0, mentionedPct: null, citedPct: null },
            placeNamesYou: null,
          },
        }),
      }),
    );
    const text = document.querySelector('[data-signal="2"]')?.textContent ?? '';
    expect(text).toContain('Cites your site in 5%');
    expect(text.match(/Cites your site/g)).toHaveLength(1);
  });

  it('a done brief shows the link of the user as a safe link', async () => {
    await show(briefView({ ...base, resultUrl: 'https://me.example/post?x=1', prove: prove() }));
    const link = [...document.querySelectorAll('a')].find((a) =>
      a.textContent?.includes('me.example'),
    );
    expect(pageText()).toContain('Your link');
    expect(link?.getAttribute('href')).toBe('https://me.example/post?x=1');
    expect(link?.rel).toBe('noopener noreferrer nofollow');
  });

  it('a javascript: link is text, not a link', async () => {
    await show(briefView({ ...base, resultUrl: 'javascript:alert(1)', prove: prove() }));
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it('shows no link line when the user gave none', async () => {
    await show(briefView({ ...base, resultUrl: null, prove: prove() }));
    expect(pageText()).not.toContain('Your link');
  });

  it('signal 2 shows Before and After, and No answers for a null share', async () => {
    await show(
      briefView({
        ...base,
        prove: prove({
          signal2: {
            before: { answers: 0, mentionedPct: null, citedPct: null },
            after: { answers: 12, mentionedPct: 25, citedPct: 8 },
            placeNamesYou: 3,
          },
        }),
      }),
    );
    const text = document.querySelector('[data-signal="2"]')?.textContent ?? '';
    expect(text).toContain('Before');
    expect(text).toContain('No answers');
    expect(text).toContain('After');
    expect(text).toContain('25%');
    expect(text).toContain('3 answers now cite the place and name you');
  });
});

describe('BriefDialog: Listen plans', () => {
  const thread = listenThread();
  const reply = (over: Partial<BriefView> = {}) =>
    briefView({
      placeKey: thread.placeKey,
      kind: 'listen_thread',
      title: thread.title,
      content: listenThreadContent,
      exampleUrls: [thread.placeKey],
      ...over,
    });
  const showReply = (view: BriefView) => show(view, {}, thread);

  it('a reply plan shows 4 headings, the points as a list and the rules link', async () => {
    await showReply(reply());
    const headings = [...document.querySelectorAll('[role="dialog"] h3')].map((h) => h.textContent);
    expect(headings).toEqual(
      expect.arrayContaining([
        'What the thread asks',
        'What the replies miss',
        'Points you can make (pick 1 or 2)',
        'Before you post',
      ]),
    );
    expect(pageText()).toContain('The poster asks how to see AI answers.');
    expect(pageText()).toContain('Nobody names a free tool');
    const points = [...document.querySelectorAll('[role="dialog"] ul li')].map(
      (li) => li.textContent,
    );
    expect(points).toContain('Start with 10 questions your buyers ask.');
    expect(points).toContain('Check the answers once a week.');
    expect(pageText()).toContain('Say that you work for the brand.');
    const rules = [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Read the rules of r/saas',
    );
    expect(rules?.getAttribute('href')).toBe('https://www.reddit.com/r/saas/about/rules');
  });

  it('a reply plan for X has no rules link', async () => {
    await showReply(reply({ content: { ...listenThreadContent, rulesUrl: null } as never }));
    expect(pageText()).toContain('Before you post');
    expect(pageText()).not.toContain('Read the rules');
  });

  it('hides the heading of what the replies miss when nothing is missing', async () => {
    await showReply(reply({ content: { ...listenThreadContent, missing: [] } as never }));
    expect(pageText()).not.toContain('What the replies miss');
  });

  it('shows the Done hint of a reply and needs a link', async () => {
    await showReply(reply());
    await click(buttonByName('I did it'));
    expect(pageText()).toContain(
      'Paste the link of your reply. On Reddit, open your reply in a browser and copy the address. A share link with /s/ does not work.',
    );
    expect(buttonByName('Mark as done')?.hasAttribute('disabled')).toBe(true);
  });

  it('sends the reply link and shows the error text of the server', async () => {
    const mock = await showReply(reply());
    await click(buttonByName('I did it'));
    const link = 'https://www.reddit.com/r/saas/comments/abc123/x/';
    await setValue(field('Link to your reply'), link);
    const fallback = mock.getMockImplementation()!;
    mock.mockImplementation(async (input, init) =>
      init?.method !== 'PATCH'
        ? fallback(input, init)
        : new Response(
            JSON.stringify(
              apiFailure(400, 'INVALID_URL', 'Use the link of your reply in this thread.').body,
            ),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
    );
    await click(buttonByName('Mark as done'));
    expect(sentBodies(mock, BRIEF)).toEqual([{ action: 'done', resultUrl: link }]);
    expect(pageText()).toContain('Use the link of your reply in this thread.');
  });

  it('a topic plan shows its sections, its post links, and no link made from its key', async () => {
    const topic = listenTopic();
    await show(
      briefView({
        placeKey: topic.placeKey,
        kind: 'listen_topic',
        title: topic.title,
        content: listenTopicContent,
        exampleUrls: ['https://www.reddit.com/r/seo/comments/zzz999/which_tracker/'],
      }),
      {},
      topic,
    );
    expect(document.querySelector('h2')?.textContent).toBe('Picking an AI citation tracker');
    expect(pageText()).toContain('Four posts this week ask it.');
    expect(pageText()).toContain('Which tracker is cheapest?');
    expect(pageText()).toContain('A comparison table');
    expect(pageText()).not.toContain('topic:2026');
    const hrefs = [...document.querySelectorAll('[role="dialog"] a')].map((a) =>
      a.getAttribute('href'),
    );
    expect(hrefs).toEqual(['https://www.reddit.com/r/seo/comments/zzz999/which_tracker/']);
  });

  describe('Prove', () => {
    const signal = (
      state: NonNullable<BriefView['prove']>['signal1']['state'],
      score: number | null = null,
    ) =>
      reply({
        status: 'done',
        doneAt: '2026-12-18T12:00:00Z',
        prove: prove({
          signal1: { state, checkedOn: '2026-12-20', impressions: null, score },
        }),
      });
    const row = () => document.querySelector('[data-signal="1"]')?.textContent ?? '';

    it('a live reply shows its score', async () => {
      await showReply(signal('live', 12));
      expect(row()).toContain('Your reply is live');
      expect(row()).toContain('Score 12');
    });

    it('a removed reply says so as a result, not as an alert', async () => {
      await showReply(signal('removed'));
      expect(row()).toContain('Your reply was removed');
      expect(document.querySelector('[data-signal="1"] [role="alert"]')).toBeNull();
    });

    it('an unreadable reply says the check failed', async () => {
      await showReply(signal('unreadable'));
      expect(row()).toContain('Could not check your reply');
    });

    it('a reply does not claim that the place names you', async () => {
      await showReply(signal('live', 1));
      expect(pageText()).not.toContain('The place names you');
    });

    it('a platform plan keeps its own words', async () => {
      await show(
        briefView({
          content: platformContent,
          status: 'done',
          doneAt: '2026-12-18T12:00:00Z',
          prove: prove({
            signal1: { state: 'live', checkedOn: '2026-12-20', impressions: null, score: null },
          }),
        }),
      );
      expect(row()).toContain('Live');
      expect(row()).not.toContain('Your reply');
    });
  });
});

describe('BriefDialog: send the pitch by email', () => {
  const SITE = { hostname: 'hdrobots.com', brandNames: ['HD Robots'] };
  const EVENTS = '/api/events';
  const PITCH = 'pitch' in articleContent ? articleContent.pitch : { subject: '', body: '' };

  async function showWith(view: BriefView, site?: typeof SITE) {
    const mock = stubFetch({ ...csrf, [BRIEF]: ok(view), [EVENTS]: ok({}) });
    await render(
      <BriefDialog
        domainId={DOMAIN}
        briefId={BRIEF_ID}
        place={gapPlace()}
        site={site}
        onClose={onClose}
      />,
    );
    return mock;
  }

  const emailLink = () =>
    [...document.querySelectorAll('a')].find((a) => a.textContent?.trim() === COPY.sendEmail);

  it('an article plan has "Send email" before "Copy the email", with the pitch in the link', async () => {
    await showWith(briefView(), SITE);
    const link = emailLink();
    expect(link?.getAttribute('href')).toBe(pitchMailto(PITCH));
    expect(link?.hasAttribute('target')).toBe(false);
    const copy = buttonByName(COPY.copyPitch);
    expect(copy).toBeTruthy();
    expect(link!.compareDocumentPosition(copy!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a click on "Send email" counts the hand-off', async () => {
    const mock = await showWith(briefView(), SITE);
    // jsdom cannot open a mail program.
    emailLink()?.addEventListener('click', (event) => event.preventDefault());
    await click(emailLink());
    const sent = (sentBodies(mock, EVENTS) as { event: string; data: unknown }[]).filter(
      (body) => body.event === 'plan_handoff',
    );
    expect(sent.map((body) => body.data)).toEqual([
      { domainId: DOMAIN, kind: 'article', action: 'email' },
    ]);
  });

  it('has no "Send email" without the facts of the site', async () => {
    await showWith(briefView());
    expect(buttonByName(COPY.copyPitch)).toBeTruthy();
    expect(emailLink()).toBeUndefined();
  });

  it('has no "Send email" for a plan without a pitch', async () => {
    await showWith(briefView({ kind: 'own_site', content: ownSiteContent }), SITE);
    expect(emailLink()).toBeUndefined();
  });
});
