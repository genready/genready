import { describe, expect, it } from 'vitest';
import { AI_BOT_CATALOG } from '@shared/aiBots';
import type { AiBotLine } from '@shared/aiBotTypes';

const {
  aiBotAccess,
  botNames,
  groupsCaption,
  noVisitsText,
  oldEndOf,
  pagesCaption,
  windowText,
  cloudflareToast,
  lineText,
  problemText,
  unconfirmedText,
  warningText,
} = await import('./ai-bots');
const { soldPlanNames } = await import('./plan-texts');

describe('warningText', () => {
  it('names the firewall when Cloudflare refuses the bot', () => {
    expect(
      warningText({
        bot: 'Claude-SearchBot',
        visits: 610,
        status: 403,
        by: 'cloudflare',
        estimated: true,
      }),
    ).toEqual({
      title: 'Your firewall refuses Claude-SearchBot',
      body: 'About 610 visits in the last 7 days were refused (error 403: access forbidden).',
    });
  });

  it('names the server, and says no "About" for exact numbers', () => {
    expect(
      warningText({ bot: 'Googlebot', visits: 1200, status: 429, by: 'server', estimated: false }),
    ).toEqual({
      title: 'Your server refuses Googlebot',
      body: '1,200 visits in the last 7 days were told to slow down (error 429: too many requests).',
    });
  });
});

describe('old numbers', () => {
  const view = (end: string, outdated = true) => ({ outdated, range: { start: end, end } });
  const now = new Date('2026-12-23T12:00:00Z');

  it('give the last day, and nothing while the numbers are current', () => {
    expect(oldEndOf(view('2026-10-14'), now)).toBe('Oct 14');
    expect(oldEndOf(view('2026-12-22', false), now)).toBeNull();
    expect(oldEndOf({ outdated: false, range: null }, now)).toBeNull();
  });

  it('name the year when it is another one', () => {
    expect(oldEndOf(view('2025-12-24'), now)).toBe('Dec 24, 2025');
  });

  it('put the date in the window, the warning and the text about no visits', () => {
    expect(windowText(null)).toBe('Last 28 days');
    expect(windowText('Oct 14')).toBe('28 days up to Oct 14');
    expect(noVisitsText(null)).toBe('No AI bot visited this site in the last 28 days.');
    expect(noVisitsText('Oct 14')).toBe('No AI bot visited this site in the 28 days up to Oct 14.');
    const warning = {
      bot: 'Googlebot',
      visits: 610,
      status: 403,
      by: 'cloudflare' as const,
      estimated: true,
    };
    expect(warningText(warning, 'Oct 14').body).toBe(
      'About 610 visits in the 7 days up to Oct 14 were refused (error 403: access forbidden).',
    );
  });
});

describe('captions', () => {
  it('say in a sentence of their own that the numbers are estimates', () => {
    expect(groupsCaption(false)).toBe('How often each bot read a page');
    expect(groupsCaption(true)).toBe(
      'How often each bot read a page. These numbers are estimates.',
    );
    expect(pagesCaption(false)).toBeNull();
    expect(pagesCaption(true)).toBe('How many visits each page got. These numbers are estimates.');
  });
});

describe('lineText', () => {
  const line = (over: Partial<AiBotLine>): AiBotLine => ({
    bot: 'Claude-SearchBot',
    read: 0,
    refused: 0,
    refusedBy: null,
    errors: 0,
    block: 'none',
    ...over,
  });
  const training = (over: Partial<AiBotLine>) => line({ bot: 'GPTBot', ...over });

  it.each([
    ['a count', line({ read: 1190 }), 'Claude 1,190'],
    [
      'a count with refusals',
      line({ read: 20, refused: 3, refusedBy: 'cloudflare' }),
      'Claude 20 (3 refused)',
    ],
    [
      'only refusals',
      line({ refused: 1610, refusedBy: 'cloudflare' }),
      'Claude refused 1,610 times',
    ],
    ['one refusal', line({ refused: 1, refusedBy: 'cloudflare' }), 'Claude refused 1 time'],
    ['a bot that got only errors', line({ errors: 1200 }), 'Claude got only errors (1,200)'],
    ['a bot with reads and errors', line({ read: 5, errors: 12 }), 'Claude 5'],
    [
      'a block on purpose',
      line({ refused: 610, refusedBy: 'cloudflare', block: 'intentional' }),
      'Claude-SearchBot blocked on purpose',
    ],
    [
      'a robots.txt block',
      line({ bot: 'ClaudeBot', block: 'robots' }),
      'ClaudeBot blocked by your robots.txt',
    ],
    [
      'a block on purpose of a bot that still reads pages',
      line({ read: 500, refused: 3, refusedBy: 'cloudflare', block: 'intentional' }),
      'Claude-SearchBot 500 (blocked on purpose)',
    ],
    [
      'a robots.txt block of a bot that still reads pages',
      line({ bot: 'ClaudeBot', read: 1200, block: 'robots' }),
      'ClaudeBot 1,200 (blocked by your robots.txt)',
    ],
    [
      'a training bot that the firewall refuses',
      training({ refused: 40, refusedBy: 'cloudflare' }),
      'GPTBot refused 40 times by your firewall',
    ],
    [
      'a training bot that the server refuses',
      training({ refused: 40, refusedBy: 'server' }),
      'GPTBot refused 40 times by your server',
    ],
    [
      'a training bot that is refused at times',
      training({ read: 90, refused: 1300, refusedBy: 'server' }),
      'GPTBot 90 (1,300 refused by your server)',
    ],
  ])('%s', (_name, input, text) => {
    expect(lineText(input)).toBe(text);
  });
});

describe('problemText', () => {
  it('writes the words first and the code in brackets', () => {
    expect(problemText({ kind: 'status', status: 404 })).toBe(
      'The page does not exist (error 404: not found)',
    );
    expect(problemText({ kind: 'status', status: 503 })).toBe(
      'The site failed to answer (error 503: server error)',
    );
  });
  it('counts the open issues', () => {
    expect(problemText({ kind: 'issues', count: 1 })).toBe('1 open issue');
    expect(problemText({ kind: 'issues', count: 4 })).toBe('4 open issues');
  });
  it('says when a page was not scanned', () => {
    expect(problemText({ kind: 'not_scanned' })).toBe('Not scanned');
  });
});

describe('botNames', () => {
  it('gives each name once', () => {
    expect(botNames(['Claude-User', 'OAI-SearchBot', 'Claude-SearchBot'])).toBe('Claude, OpenAI');
  });
  it('keeps the id of a bot that this client does not know yet', () => {
    expect(botNames(['NewBot'])).toBe('NewBot');
    expect(AI_BOT_CATALOG.some((b) => b.id === 'NewBot')).toBe(false);
  });
});

describe('unconfirmedText', () => {
  it('follows the number', () => {
    expect(unconfirmedText(1200, false)).toBe(
      '1,200 visits used a bot name but could not be confirmed. They are not counted.',
    );
    expect(unconfirmedText(120, true)).toMatch(/^About 120 visits used/);
    expect(unconfirmedText(1, false)).toBe(
      '1 visit used a bot name but could not be confirmed. It is not counted.',
    );
  });
});

describe('aiBotAccess', () => {
  const user = (plan: string) => ({ plan });

  it('is none without a user', () => {
    expect(aiBotAccess({ user: null, isAdmin: false, account: null })).toBe('none');
  });

  it('is upgrade for the free plan', () => {
    expect(aiBotAccess({ user: user('free'), isAdmin: false, account: null })).toBe('upgrade');
  });

  it.each(['pro1', 'agency50', 'pro', 'agency', 'internal'])('is full for %s', (plan) => {
    expect(aiBotAccess({ user: user(plan), isAdmin: false, account: null })).toBe('full');
  });

  it('is full for an admin', () => {
    expect(aiBotAccess({ user: user('free'), isAdmin: true, account: null })).toBe('full');
  });

  it('uses the plan of the account, not the role of the person, for a team member', () => {
    const member = (plan: string) => ({ role: 'member' as const, plan });
    expect(aiBotAccess({ user: user('free'), isAdmin: false, account: member('agency10') })).toBe(
      'full',
    );
    expect(aiBotAccess({ user: user('free'), isAdmin: true, account: member('free') })).toBe(
      'upgrade',
    );
  });
});

describe('soldPlanNames', () => {
  it('names each plan family once', () => {
    expect(soldPlanNames()).toBe('Pro and Agency');
  });
});

describe('cloudflareToast', () => {
  const toastFor = (query: string) => cloudflareToast(new URLSearchParams(query));

  it('is null without a cf result', () => {
    expect(toastFor('gsc=connected&linked=2')).toBeNull();
    expect(toastFor('cf=other')).toBeNull();
  });

  it('counts the linked sites', () => {
    expect(toastFor('cf=connected&linked=1')).toEqual({
      title: 'Cloudflare connected. 1 site linked.',
    });
    expect(toastFor('cf=connected&linked=3')?.title).toBe('Cloudflare connected. 3 sites linked.');
  });

  it('says when no site matches, and when the sites are still being linked', () => {
    expect(toastFor('cf=connected&linked=0')?.description).toContain('None of your verified sites');
    expect(toastFor('cf=connected')).toEqual({
      title: 'Cloudflare is connected.',
      description: 'GenReady is looking for your sites in this account.',
    });
  });

  it('says that another account links the sites already', () => {
    expect(toastFor('cf=connected&linked=0&already=3')).toEqual({
      title: 'Cloudflare connected.',
      description:
        'This account covers 3 of your sites. They are connected through another account already.',
    });
    expect(toastFor('cf=connected&linked=0&already=1')?.description).toBe(
      'This account covers 1 of your sites. It is connected through another account already.',
    );
    expect(toastFor('cf=connected&linked=0&already=x')?.description).toContain(
      'None of your verified sites',
    );
  });

  it('says that the sites are paused when the account has only paused ones', () => {
    expect(toastFor('cf=connected&linked=0&paused=1')).toEqual({
      title: 'Cloudflare connected.',
      description:
        '1 of your sites is in this Cloudflare account. It is paused, so GenReady does not load its visits.',
    });
    expect(toastFor('cf=connected&linked=0&paused=3')?.description).toBe(
      '3 of your sites are in this Cloudflare account. They are paused, so GenReady does not load their visits.',
    );
    expect(toastFor('cf=connected&linked=0&paused=x')?.description).toContain(
      'None of your verified sites',
    );
  });

  it('says after a cancel only that the new connection was not made', () => {
    expect(toastFor('cf=error&reason=denied')?.title).toBe(
      'The new Cloudflare connection was not made.',
    );
  });

  it.each(['state', 'denied', 'scope', 'exchange'])('the reason %s is an error', (reason) => {
    const toast = toastFor(`cf=error&reason=${reason}`);
    expect(toast?.variant).toBe('destructive');
    expect(toast?.description).toBeTruthy();
  });

  it('does not say after an exchange error that nothing was saved', () => {
    const toast = toastFor('cf=error&reason=exchange');
    expect(toast?.title).toBe('Cloudflare did not finish the connection.');
    expect(toast?.description).toContain('Try again in a minute.');
    expect(`${toast?.title} ${toast?.description}`).not.toMatch(/saved|stored|nothing/i);
  });

  it('says after a sync error that Cloudflare is connected', () => {
    expect(toastFor('cf=error&reason=sync')).toEqual({
      title: 'Cloudflare is connected, but your sites could not be linked yet.',
      description: 'GenReady tries again tonight.',
    });
  });

  it('shows no text from the address', () => {
    const toast = toastFor('cf=error&reason=%3Cb%3Eevil');
    expect(toast).toEqual({ title: 'Could not connect Cloudflare.', variant: 'destructive' });
  });
});
