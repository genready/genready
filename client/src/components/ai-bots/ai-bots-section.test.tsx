// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusManager, useQuery } from '@tanstack/react-query';
import { botById } from '@shared/aiBots';
import type { AiBotView } from '@shared/aiBotTypes';
import {
  buttonByName,
  cleanup,
  click,
  ok,
  pageText,
  planRequired,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Routes,
} from '../search-console/test-utils';
import { csrf } from '../ai-visibility/test-fixtures';
import {
  botView,
  cloudflareDisabled,
  connection,
  CONNECTIONS,
  DOMAIN,
  emptyBotView,
  VIEW,
} from './test-fixtures';

const auth = {
  user: { plan: 'pro1' } as { plan: string } | null,
  isAdmin: false,
  account: null as { role: string; plan: string } | null,
};
const trackEvent = vi.fn();
const toast = vi.fn();
const analyzeUrl = vi.fn();
const startCloudflareConnect = vi.fn();
vi.mock('@/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/analytics', () => ({ trackEvent: (...a: unknown[]) => trackEvent(...a) }));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  analyzeUrl: (...a: unknown[]) => analyzeUrl(...a),
}));
vi.mock('@/lib/ai-bots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai-bots')>()),
  startCloudflareConnect: (...a: unknown[]) => startCloudflareConnect(...a),
}));

const { ApiError } = await import('@/lib/queryClient');
const { useVerifyDomain } = await import('@/hooks/use-domains');
const { AiBotsSection } = await import('./ai-bots-section');

const BLOCK = `${VIEW}/blocks/Claude-SearchBot`;
const onVerify = vi.fn();
const site = {
  domainId: DOMAIN,
  hostname: 'example.com',
  issuesHref: `/dashboard/domains/${DOMAIN}/issues`,
  onVerify,
};

async function show(view: AiBotView, extra: Routes = {}, props: Partial<typeof site> = {}) {
  const routes: Routes = { ...csrf, [VIEW]: ok(view), ...extra };
  const mock = stubFetch(routes);
  // The title of the page names the section, and gets the focus from it.
  await render(
    <>
      <h1 id="ai-bots-heading" tabIndex={-1} />
      <AiBotsSection {...site} {...props} />
    </>,
  );
  return {
    mock,
    set: (next: Routes) => Object.assign(routes, next),
    loads: () => requestedPaths(mock).filter((p) => p === VIEW).length,
  };
}

const heading = () => document.querySelector<HTMLElement>('#ai-bots-heading');
const status = () => document.querySelector('[role="status"]');
const rowOf = (path: string) =>
  [...document.querySelectorAll('tbody tr')].find((r) => r.textContent?.includes(path));
const events = (name: string) => trackEvent.mock.calls.filter(([event]) => event === name);

beforeEach(() => {
  window.history.replaceState(null, '', `/dashboard/domains/${DOMAIN}`);
});
afterEach(() => {
  cleanup();
  auth.user = { plan: 'pro1' };
  auth.isAdmin = false;
  auth.account = null;
});

describe('AiBotsSection: who sees it', () => {
  const seen = () => events('ai_bots_upgrade_prompt_seen');

  it('shows a free account the upgrade card, and asks only if Cloudflare is on', async () => {
    auth.user = { plan: 'free' };
    const { mock } = await show(botView(), { [CONNECTIONS]: ok([]) });
    expect(document.querySelector('section')?.getAttribute('aria-labelledby')).toBe(heading()?.id);
    expect(pageText()).toContain('Included in the Pro and Agency plans.');
    expect(document.querySelector('a[href="/pricing"]')?.textContent).toBe('See plans');
    expect(requestedPaths(mock)).toEqual([CONNECTIONS]);
    expect(seen()).toEqual([['ai_bots_upgrade_prompt_seen', { domainId: DOMAIN }]]);
  });

  it.each([
    ['nothing, when Cloudflare is off on the server', cloudflareDisabled, ''],
    [
      'the way to try again, when the server does not tell',
      { status: 503, body: {} },
      'Could not load AI bot visits.Try again',
    ],
  ])('in place of the upgrade card it shows %s', async (_name, reply, text) => {
    auth.user = { plan: 'free' };
    await show(botView(), { [CONNECTIONS]: reply });
    expect(document.body.textContent).toBe(text);
    expect(seen()).toEqual([]);
  });

  it('shows no upgrade card before the server answers', async () => {
    auth.user = { plan: 'free' };
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    await render(<AiBotsSection {...site} />);
    expect(document.body.textContent).toBe('Loading AI bot visits...');
    expect(seen()).toEqual([]);
  });

  it('shows nothing to a person who is signed out', async () => {
    auth.user = null;
    const { mock } = await show(botView());
    expect(document.body.textContent).toBe('');
    expect(mock).not.toHaveBeenCalled();
  });

  it('follows the server when it answers PLAN_REQUIRED', async () => {
    await show(botView(), { [VIEW]: planRequired, [CONNECTIONS]: ok([]) });
    expect(pageText()).toContain('See plans');
  });

  it('renders nothing when Cloudflare is switched off on the server', async () => {
    await show(botView(), { [VIEW]: cloudflareDisabled });
    expect(document.body.textContent).toBe('');
  });

  it('gives a team member the numbers by the plan of the account', async () => {
    auth.user = { plan: 'free' };
    auth.account = { role: 'member', plan: 'pro1' };
    await show(botView());
    expect(pageText()).toContain('Your firewall refuses Claude-SearchBot');
  });
});

describe('AiBotsSection: states', () => {
  // The switch can be off on the server, and only the first answer tells it.
  it('says that it loads before the first answer', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    await render(<AiBotsSection {...site} />);
    expect(document.body.textContent).toBe('Loading AI bot visits...');
  });

  it('says when the data could not be loaded, and tries again', async () => {
    const server = await show(botView(), { [VIEW]: { status: 503, body: {} } });
    expect(pageText()).toContain('Could not load AI bot visits.');
    const answer = server.mock.getMockImplementation()!;
    let finish: () => void = () => undefined;
    server.mock.mockImplementation(async (input, init) => {
      await new Promise<void>((resolve) => (finish = resolve));
      return answer(input, init);
    });
    server.set({ [VIEW]: ok(botView()) });
    await click(buttonByName('Try again'));
    expect(pageText()).toContain('Loading AI bot visits...');
    await act(async () => finish());
    await settle();
    expect(pageText()).toContain('Your firewall refuses Claude-SearchBot');
  });

  it('unverified: opens the verify dialog of the page', async () => {
    await show(emptyBotView({ state: 'unverified' }));
    expect(pageText()).toContain('Verify this site first.');
    await click(buttonByName('Verify this site'));
    expect(onVerify).toHaveBeenCalledTimes(1);
  });

  it('loads again after the site is verified', async () => {
    const routes: Routes = {
      ...csrf,
      [VIEW]: ok(emptyBotView({ state: 'unverified' })),
      [`/api/domains/${DOMAIN}/verify`]: { body: { status: 'verified' } },
    };
    stubFetch(routes);
    function Verify() {
      const { mutate } = useVerifyDomain(DOMAIN);
      return <button onClick={() => mutate('dns')}>Check now</button>;
    }
    await render(
      <>
        <Verify />
        <AiBotsSection {...site} />
      </>,
    );
    routes[VIEW] = ok(emptyBotView({ state: 'not_connected' }));
    await click(buttonByName('Check now'));
    expect(buttonByName('Connect Cloudflare')).toBeDefined();
  });

  it('not connected: says what the approval covers and connects this site', async () => {
    await show(emptyBotView({ state: 'not_connected' }));
    const text = pageText();
    expect(text).toContain('The approval covers your whole Cloudflare account.');
    expect(text).toContain('GenReady reads visits only for the sites that you have in GenReady.');
    expect(text).toContain('It cannot change anything in Cloudflare.');
    expect(text).toContain('The site must use the Cloudflare proxy.');
    expect(document.querySelector('a[href="/help/ai-bot-visits"]')?.textContent).toBe(
      'Read the guide to AI bot visits',
    );
    await click(buttonByName('Connect Cloudflare'));
    expect(startCloudflareConnect).toHaveBeenCalledWith(DOMAIN);
  });

  it('no zone: names the site and offers another account', async () => {
    await show(emptyBotView({ state: 'no_zone' }));
    expect(pageText()).toContain(
      'GenReady found no zone for example.com in your connected Cloudflare accounts. The site may be in another account, or it may not use Cloudflare. GenReady checks again every night.',
    );
    await click(buttonByName('Connect another account'));
    expect(startCloudflareConnect).toHaveBeenCalledWith(DOMAIN);
  });

  it('loading, a failed first load and no traffic have their own words', async () => {
    await show(emptyBotView({ state: 'loading', historyLoading: true }));
    expect(pageText()).toContain('GenReady is loading the visits from Cloudflare.');
    cleanup();
    await show(emptyBotView({ state: 'load_failed', syncError: true }));
    expect(pageText()).toContain('The first load did not work. GenReady tries again tonight.');
    expect(pageText()).not.toContain('The last update did not work');
    cleanup();
    await show(emptyBotView({ state: 'no_traffic' }));
    expect(pageText()).toContain('This site does not send its traffic through Cloudflare');
  });

  it('access lost: shows Reconnect above the stored numbers', async () => {
    await show(botView({ accessLost: true }));
    const text = pageText();
    expect(text.indexOf('Cloudflare access ended')).toBeGreaterThan(-1);
    expect(text.indexOf('Cloudflare access ended')).toBeLessThan(text.indexOf('ChatGPT 90'));
    await click(buttonByName('Reconnect Cloudflare'));
    expect(startCloudflareConnect).toHaveBeenCalledWith(DOMAIN);
  });

  it.each(['no_zone', 'load_failed'] as const)(
    'access lost with the state %s: shows only Reconnect',
    async (state) => {
      await show(emptyBotView({ state, accessLost: true }));
      expect(buttonByName('Reconnect Cloudflare')).toBeDefined();
      expect(buttonByName('Connect another account')).toBeUndefined();
      expect(pageText()).not.toContain('tries again tonight');
    },
  );

  it('a failed update leaves the numbers, with a line about it', async () => {
    await show(botView({ syncError: true }));
    expect(pageText()).toContain('The last update from Cloudflare did not work.');
    expect(pageText()).not.toContain('or more old');
    expect(pageText()).toContain('ChatGPT 90');
  });

  it('a member sees no connect, reconnect or disconnect button', async () => {
    auth.account = { role: 'member', plan: 'pro1' };
    for (const view of [
      emptyBotView({ state: 'not_connected' }),
      emptyBotView({ state: 'no_zone' }),
      botView({ accessLost: true }),
    ]) {
      await show(view);
      expect(buttonByName(/connect/i)).toBeUndefined();
      expect(pageText()).toContain('Only the account owner can connect Cloudflare.');
      cleanup();
    }
  });

  it('old numbers show their last day in the header, the warning and the empty text', async () => {
    const range = { start: '2020-09-17', end: '2020-10-14' };
    await show(botView({ outdated: true, range, accessLost: true }));
    expect(pageText()).toContain('28 days up to Oct 14, 2020');
    expect(status()?.textContent).toContain('in the 7 days up to Oct 14, 2020');
    expect(pageText()).not.toMatch(/last (7|28) days/i);
    cleanup();
    await show(botView({ outdated: true, range, warnings: [], groups: [], pages: [] }));
    expect(pageText()).toContain('No AI bot visited this site in the 28 days up to Oct 14, 2020.');
    expect(pageText()).not.toMatch(/last 28 days/i);
  });

  it('says in one sentence that no bot came', async () => {
    await show(botView({ warnings: [], groups: [], pages: [], unconfirmed: 0 }));
    expect(pageText()).toContain('No AI bot visited this site in the last 28 days.');
    expect(pageText()).not.toContain('No visits');
    expect(document.querySelector('table')).toBeNull();
  });
});

describe('AiBotsSection: a paused site', () => {
  const PAUSED = 'This site is paused, so GenReady does not load new visits.';

  it.each(['loading', 'load_failed', 'no_zone'] as const)(
    'replaces the text of %s',
    async (state) => {
      await show(emptyBotView({ state, paused: true }));
      expect(pageText()).toContain(PAUSED);
      expect(pageText()).not.toMatch(/tonight|as soon as they arrive|every night/);
    },
  );

  it('says it above the stored numbers, in place of the line about a failed update', async () => {
    await show(botView({ syncError: true, paused: true }));
    const text = pageText();
    expect(text.indexOf(PAUSED)).toBeGreaterThan(-1);
    expect(text.indexOf(PAUSED)).toBeLessThan(text.indexOf('ChatGPT 90'));
    expect(text).not.toContain('The last update did not work');
  });

  it('keeps Reconnect when the access ended too', async () => {
    await show(emptyBotView({ state: 'load_failed', accessLost: true, paused: true }));
    expect(pageText()).toContain(PAUSED);
    expect(buttonByName('Reconnect Cloudflare')).toBeDefined();
  });

  it('leaves the other states alone', async () => {
    await show(emptyBotView({ state: 'not_connected', paused: true }));
    expect(pageText()).not.toContain(PAUSED);
    expect(buttonByName('Connect Cloudflare')).toBeDefined();
  });
});

describe('AiBotsSection: polling of the first load', () => {
  // The time also goes on by itself, so that settle() of the test utils works.
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });
  async function seconds(n: number) {
    for (let i = 0; i < n; i += 10) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      await settle();
    }
  }
  const loading = emptyBotView({ state: 'loading', historyLoading: true });
  const LINE = 'GenReady is still loading older days. The numbers grow until it is done.';

  it('asks every 10 seconds until the numbers come', async () => {
    const server = await show(loading);
    expect(server.loads()).toBe(1);
    await seconds(20);
    expect(server.loads()).toBe(3);
    server.set({ [VIEW]: ok(botView()) });
    await seconds(10);
    expect(pageText()).toContain('ChatGPT 90');
    const loads = server.loads();
    await seconds(60);
    expect(server.loads()).toBe(loads);
  });

  it('goes on while the numbers grow, with a quiet line above the groups', async () => {
    const server = await show(botView({ historyLoading: true, syncError: false }));
    const text = pageText();
    expect(text.indexOf(LINE)).toBeGreaterThan(-1);
    expect(text.indexOf(LINE)).toBeLessThan(text.indexOf('ChatGPT 90'));
    expect(status()?.textContent).not.toContain(LINE);
    await seconds(20);
    expect(server.loads()).toBe(3);
    server.set({ [VIEW]: ok(botView()) });
    await seconds(10);
    expect(pageText()).not.toContain(LINE);
    await seconds(60);
    expect(server.loads()).toBe(4);
  });

  it('does not say that no bot came before the load is done', async () => {
    await show(botView({ historyLoading: true, warnings: [], groups: [], pages: [] }));
    expect(pageText()).toContain(LINE);
    expect(pageText()).not.toContain('No AI bot visited');
  });

  it('keeps the numbers when a poll fails, and offers Try again in place of the line', async () => {
    const server = await show(botView({ historyLoading: true }));
    server.set({ [VIEW]: { status: 503, body: {} } });
    await seconds(10);
    expect(pageText()).toContain('ChatGPT 90');
    expect(pageText()).not.toContain(LINE);
    const loads = server.loads();
    await seconds(60);
    expect(server.loads()).toBe(loads);
    server.set({ [VIEW]: ok(botView()) });
    await click(buttonByName('Try again'));
    expect(pageText()).not.toContain('Could not load');
  });

  it('stops on an error and says so', async () => {
    const server = await show(loading);
    server.set({ [VIEW]: { status: 503, body: {} } });
    await seconds(10);
    expect(pageText()).toContain('Could not load AI bot visits.');
    const loads = server.loads();
    await seconds(60);
    expect(server.loads()).toBe(loads);
  });

  it('asks once a minute after the first 3 minutes', async () => {
    const server = await show(loading);
    await seconds(180);
    const loads = server.loads();
    expect(loads).toBeGreaterThanOrEqual(18);
    expect(loads).toBeLessThanOrEqual(20);
    await seconds(300);
    expect(server.loads() - loads).toBeGreaterThanOrEqual(4);
    expect(server.loads() - loads).toBeLessThanOrEqual(6);
  });

  it('linking: asks until the site has a link', async () => {
    const server = await show(emptyBotView({ state: 'linking' }));
    expect(pageText()).toContain('GenReady is looking for this site in your Cloudflare account.');
    expect(buttonByName('Connect another account')).toBeUndefined();
    server.set({ [VIEW]: ok(emptyBotView({ state: 'no_zone' })) });
    await seconds(10);
    expect(pageText()).toContain('GenReady found no zone for example.com');
    const loads = server.loads();
    await seconds(60);
    expect(server.loads()).toBe(loads);
  });

  it('linking: a failed poll offers Try again', async () => {
    const server = await show(emptyBotView({ state: 'linking' }));
    server.set({ [VIEW]: { status: 503, body: {} } });
    await seconds(10);
    expect(buttonByName('Try again')).toBeDefined();
    expect(pageText()).not.toContain('is looking for this site');
  });

  it('stops while the tab is hidden', async () => {
    const server = await show(loading);
    focusManager.setFocused(false);
    const loads = server.loads();
    await seconds(60);
    expect(server.loads()).toBe(loads);
  });

  it('does not poll in another state', async () => {
    const server = await show(emptyBotView({ state: 'no_zone' }));
    await seconds(60);
    expect(server.loads()).toBe(1);
  });
});

describe('AiBotsSection: the refused warning', () => {
  it('is a status with a text label, the words and the code', async () => {
    await show(botView());
    expect(status()?.textContent).toContain('Warning');
    expect(status()?.textContent).toContain('Your firewall refuses Claude-SearchBot');
    expect(status()?.textContent).toContain(
      'About 610 visits in the last 7 days were refused (error 403: access forbidden).',
    );
    expect(events('ai_bots_refused_shown')).toEqual([
      ['ai_bots_refused_shown', { domainId: DOMAIN, bot: 'Claude-SearchBot' }],
    ]);
  });

  it('links to the part of the help article for the side that refuses', async () => {
    const [warning] = botView().warnings;
    await show(botView({ warnings: [warning, { ...warning, bot: 'Googlebot', by: 'server' }] }));
    const links = [...document.querySelectorAll('a[href^="/help/"]')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/help/ai-bot-visits#cloudflare',
      '/help/ai-bot-visits#server',
    ]);
    expect(links[1].getAttribute('aria-label')).toBe('How to fix: your server refuses Googlebot');
    expect(events('ai_bots_refused_shown')).toHaveLength(1);
  });

  it('sends no event without a warning', async () => {
    await show(botView({ warnings: [] }));
    expect(status()).toBeNull();
    expect(events('ai_bots_refused_shown')).toHaveLength(0);
  });

  it('"I block this on purpose" saves the block, and the warning goes', async () => {
    const server = await show(botView(), { [BLOCK]: ok(undefined) });
    const blocked = botView({ warnings: [] });
    blocked.groups[1].bots[1].block = 'intentional';
    server.set({ [VIEW]: ok(blocked) });
    const button = buttonByName('I block this on purpose: Claude-SearchBot');
    button?.focus();
    await click(button);

    const put = server.mock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(String(put?.[0])).toBe(BLOCK);
    expect(status()).toBeNull();
    expect(pageText()).toContain('Claude-SearchBot blocked on purpose');
    expect(document.activeElement).toBe(heading());
    expect(events('ai_bots_block_marked_intentional')).toEqual([
      ['ai_bots_block_marked_intentional', { domainId: DOMAIN, bot: 'Claude-SearchBot' }],
    ]);
  });

  it('"Undo" takes the mark away', async () => {
    const blocked = botView({ warnings: [] });
    blocked.groups[1].bots[1].block = 'intentional';
    const server = await show(blocked, { [BLOCK]: ok(undefined) });
    server.set({ [VIEW]: ok(botView()) });
    await click(buttonByName('Undo: Claude-SearchBot blocked on purpose'));
    const del = server.mock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(del?.[0])).toBe(BLOCK);
    expect(status()).not.toBeNull();
    expect(events('ai_bots_block_marked_intentional')).toHaveLength(0);
  });

  it('says so when the block is saved and the new numbers do not load', async () => {
    const server = await show(botView(), { [BLOCK]: ok(undefined) });
    server.set({ [VIEW]: { status: 503, body: {} } });
    await click(buttonByName('I block this on purpose: Claude-SearchBot'));
    expect(toast).not.toHaveBeenCalled();
    expect(pageText()).toContain('Could not load AI bot visits.');
    expect(pageText()).toContain('ChatGPT 90');
    server.set({ [VIEW]: ok(botView({ warnings: [] })) });
    await click(buttonByName('Try again'));
    expect(status()).toBeNull();
    expect(pageText()).not.toContain('Could not load');
  });

  it('says when the block could not be saved, and keeps the warning', async () => {
    await show(botView(), { [BLOCK]: { status: 503, body: {} } });
    await click(buttonByName('I block this on purpose: Claude-SearchBot'));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Could not save this.', variant: 'destructive' }),
    );
    expect(status()).not.toBeNull();
    expect(events('ai_bots_block_marked_intentional')).toHaveLength(0);
  });
});

describe('AiBotsSection: the groups', () => {
  const group = (title: string) =>
    [...document.querySelectorAll('dt')].find((dt) => dt.textContent === title)?.nextElementSibling;
  const lines = (title: string) =>
    [...(group(title)?.querySelectorAll('li') ?? [])].map((li) => li.textContent);

  it('shows the 4 groups in the same order, each bot with text for its state', async () => {
    await show(botView());
    expect([...document.querySelectorAll('dt')].map((dt) => dt.textContent)).toEqual([
      'Answers a user now',
      'AI search',
      'Training',
      'Google and Bing',
    ]);
    expect(lines('Answers a user now')).toEqual(['ChatGPT 90', 'Claude 20 (3 refused)']);
    expect(lines('AI search')).toEqual(['OpenAI 1,190', 'Claude refused 2,400 times']);
    expect(lines('Training')).toEqual([
      'Common Crawl 510',
      'ClaudeBot 4 (blocked by your robots.txt)',
    ]);
    expect(group('Google and Bing')?.textContent).toBe('No visits');
  });

  it('says once for each block that the numbers are estimates', async () => {
    await show(botView({ estimated: true, warnings: [] }));
    expect(pageText()).toContain('How often each bot read a page. These numbers are estimates.');
    expect(pageText()).toContain('How many visits each page got. These numbers are estimates.');
    expect(pageText()).toContain('About 120 visits used a bot name');
    cleanup();
    await show(botView({ warnings: [] }));
    expect(pageText()).toContain('How often each bot read a page');
    expect(pageText()).not.toMatch(/\babout\b|estimate/i);
  });
});

describe('AiBotsSection: Fix these first', () => {
  it('has a header with scope for each column', async () => {
    await show(botView());
    const headers = [...document.querySelectorAll('thead th')];
    expect(headers.map((th) => th.textContent)).toEqual([
      'Page',
      'Visits',
      'Bots',
      'Problem',
      'Action',
    ]);
    expect(headers.every((th) => th.getAttribute('scope') === 'col')).toBe(true);
  });

  it('shows the path, the visits, the bots once each and the problem in words', async () => {
    await show(botView());
    const text = rowOf('/old-guide')?.textContent;
    expect(text).toContain('18');
    expect(text).toContain('Claude, OpenAI');
    expect(text).toContain('The page does not exist (error 404: not found)');
    expect(rowOf('/old-guide')?.querySelector('a, button')).toBeNull();
  });

  it('opens the report of the page, or the issues of the site', async () => {
    await show(botView());
    const open = (path: string) => rowOf(path)?.querySelector('a');
    expect(open('/submit-ai-tool')?.getAttribute('href')).toBe('/dashboard/report/r1');
    expect(open('/submit-ai-tool')?.getAttribute('aria-label')).toBe('Open /submit-ai-tool');
    expect(open('/pricing')?.getAttribute('href')).toBe(site.issuesHref);
  });

  it('has no button for open issues when the site has no report', async () => {
    await show(botView(), {}, { issuesHref: undefined });
    expect(rowOf('/pricing')?.querySelector('a, button')).toBeNull();
    expect(rowOf('/submit-ai-tool')?.querySelector('a')).not.toBeNull();
  });

  it('says when no page needs a fix', async () => {
    await show(botView({ pages: [] }));
    expect(pageText()).toContain('No known problems on the pages that these bots visited.');
    expect(document.querySelector('table')).toBeNull();
  });

  it.each([
    ['every AI bot was refused', { bot: 'Claude-SearchBot', refused: 90 }, {}],
    ['only Google came', { bot: 'Googlebot', read: 900 }, {}],
    ['the first load runs', { bot: 'ChatGPT-User', read: 9 }, { historyLoading: true }],
  ])('says nothing about the pages when %s', async (_name, bot, over) => {
    const line = { read: 0, refused: 0, refusedBy: null, errors: 0, block: 'none' as const };
    const group = botById(bot.bot)!.group;
    await show(botView({ pages: [], groups: [{ group, bots: [{ ...line, ...bot }] }], ...over }));
    expect(pageText()).not.toContain('No known problems');
    expect(pageText()).not.toContain('Fix these first');
  });

  it('scans a page, and only its row is busy', async () => {
    let finish: (r: { jobId: string }) => void = () => undefined;
    analyzeUrl.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await show(botView());
    await click(buttonByName('Scan /ai-tools/swimm'));
    expect(analyzeUrl).toHaveBeenCalledWith('https://example.com/ai-tools/swimm');
    expect(rowOf('/ai-tools/swimm')?.textContent).toContain('Starting...');
    expect(rowOf('/ai-tools/other')?.textContent).not.toContain('Starting...');
    await act(async () => finish({ jobId: 'job1' }));
    await settle();
    expect(window.location.pathname).toBe('/report/job1');
  });

  it('shows a scan error on its row only', async () => {
    analyzeUrl.mockRejectedValueOnce(new Error('The page did not answer.'));
    await show(botView());
    await click(buttonByName('Scan /ai-tools/swimm'));
    expect(rowOf('/ai-tools/swimm')?.querySelector('[role="alert"]')?.textContent).toBe(
      'The page did not answer.',
    );
    expect(document.querySelectorAll('tbody [role="alert"]')).toHaveLength(1);
  });

  it.each([
    ['anon_daily_cap', 'signup'],
    ['user_daily_cap', 'upgrade'],
  ])('opens the dialog for the scan limit %s', async (reason) => {
    analyzeUrl.mockRejectedValueOnce(
      new ApiError(429, { code: 'SCAN_GUARDRAIL_REACHED', reason, plan: 'free' }, 'Limit'),
    );
    await show(botView());
    await click(buttonByName('Scan /ai-tools/swimm'));
    expect(document.querySelectorAll('[role="dialog"], [role="alertdialog"]')).toHaveLength(1);
  });
});

describe('AiBotsSection: not confirmed visits', () => {
  it('has a line only when there are any', async () => {
    await show(botView());
    expect(pageText()).toContain(
      '120 visits used a bot name but could not be confirmed. They are not counted.',
    );
    cleanup();
    await show(botView({ unconfirmed: 0 }));
    expect(pageText()).not.toContain('could not be confirmed');
  });
});

describe('AiBotsSection: words for every error number', () => {
  it('shows no error number without words', async () => {
    const statuses = [401, 403, 429, 451];
    const view = botView({
      warnings: statuses.map((s, i) => ({
        bot: ['ChatGPT-User', 'Claude-User', 'OAI-SearchBot', 'Googlebot'][i],
        visits: 50,
        status: s,
        by: 'cloudflare' as const,
        estimated: false,
      })),
      pages: [404, 410, 500, 503, 522].map((s) => ({
        url: `https://example.com/p-${s}x`,
        visits: 90,
        bots: ['ChatGPT-User'],
        problem: { kind: 'status' as const, status: s },
      })),
    });
    await show(view);
    const text = pageText();
    for (const code of [...statuses, 404, 410, 500, 503, 522]) {
      const all = text.match(new RegExp(`\\b${code}\\b`, 'g')) ?? [];
      const worded = text.match(new RegExp(`\\w \\(error ${code}: [a-z][^)]+\\)`, 'g')) ?? [];
      expect(all.length, String(code)).toBeGreaterThan(0);
      expect(worded.length, String(code)).toBe(all.length);
    }
  });
});

describe('AiBotsSection: back from Cloudflare', () => {
  it('shows the result once, cleans the address and loads the view and the connections', async () => {
    window.history.replaceState(null, '', `/dashboard/domains/${DOMAIN}?cf=connected&linked=2&x=1`);
    const mock = stubFetch({ [VIEW]: ok(botView()), [CONNECTIONS]: ok([connection()]) });
    function Connections() {
      useQuery({
        queryKey: ['ai-bots', 'connections'],
        queryFn: async () => (await fetch(CONNECTIONS)).json(),
        initialData: {},
        staleTime: Infinity,
      });
      return null;
    }
    await render(
      <>
        <Connections />
        <AiBotsSection {...site} />
      </>,
    );
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({ title: 'Cloudflare connected. 2 sites linked.' });
    expect(window.location.search).toBe('?x=1');
    expect(requestedPaths(mock)).toContain(VIEW);
    expect(requestedPaths(mock)).toContain(CONNECTIONS);
  });

  it('shows the reason of an error', async () => {
    window.history.replaceState(null, '', `/dashboard/domains/${DOMAIN}?cf=error&reason=denied`);
    await show(emptyBotView({ state: 'not_connected' }));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
    expect(window.location.search).toBe('');
  });

  it('leaves the result of Google alone', async () => {
    window.history.replaceState(null, '', `/dashboard/domains/${DOMAIN}?gsc=connected&linked=2`);
    await show(botView());
    expect(toast).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?gsc=connected&linked=2');
  });
});
