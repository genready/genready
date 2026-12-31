// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';

// The page of a self-hosted copy has this tag. selfHost() reads it once.
vi.hoisted(() => {
  const tag = document.createElement('meta');
  tag.name = 'genready-self-host';
  tag.content = JSON.stringify({ address: 'http://192.0.2.7:3030', turnstileSiteKey: null });
  document.head.appendChild(tag);
});

import App from '../App';
import { getQueryFn } from '../lib/queryClient';
import {
  cleanup,
  pageText,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
  type Routes,
} from '../components/search-console/test-utils';

const NOBODY: Reply = { status: 401, body: { message: 'Not signed in' } };
const ADMIN: Reply = {
  body: {
    id: 'u1',
    username: 'ada',
    name: 'Ada',
    email: 'ada@example.com',
    role: 'admin',
    plan: 'selfhost',
    hasPassword: true,
  },
};
const settings = (values: object): Reply => ({
  body: { upgradeNudgeEnabled: true, selfHosted: true, googleSignIn: false, ...values },
});
const FIRST = settings({ firstAccount: true, signupOpen: true });
const CLOSED = settings({ firstAccount: false, signupOpen: false });
const OPEN = settings({ firstAccount: false, signupOpen: true });
const USAGE: Reply = {
  body: { plan: 'selfhost', used: 3, isUnlimited: true, dailyCap: null, scansToday: 3 },
};

const REPORT_ID = 'acae9782-1111-4222-8333-444455556666';
const REPORT = {
  id: REPORT_ID,
  url: 'https://example.com/a',
  status: 'complete',
  screenshotUrl: null,
  createdAt: '2026-12-24T10:00:00.000Z',
  finalScores: null,
  deterministicData: {},
  aiPromptResults: null,
  // What the server of a copy sends to a visitor (reportViewerGate.routes.test.ts).
  meta: { locked: ['fixFiles', 'pdfExport'], ownerPaid: false },
};

/** Words that only the cloud shows. */
const CLOUD_WORDS =
  /pricing|\bupgrade\b|paid plan|free account|free plan|\bblog\b|sign up|get cited|for agencies|\bcredits?\b|your plan|a week\b/i;

/** Every text that the page had, also one that went away again. */
let seen: string[] = [];
let observer: MutationObserver;

async function open(path: string, routes: Routes) {
  window.history.pushState({}, '', path);
  const fetchMock = stubFetch(
    Object.assign(routes, {
      '/api/usage': USAGE,
      '/api/domains': { body: { domains: [] } },
      '/api/my-reports': { body: { reports: [], total: 0 } },
    }),
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: getQueryFn({ on401: 'throw' }) } },
  });
  await render(<App queryClient={queryClient} />);
  // The code of a page is loaded when somebody opens it.
  await vi.waitFor(
    async () => {
      await settle();
      // The sidebar has a heading too, and it is there before the page.
      const page = document.querySelector('main') ?? document;
      expect(page.querySelector('h1, h2, form')).not.toBeNull();
    },
    { timeout: 20_000 },
  );
  await settle();
  expect(pageText()).not.toContain('This page hit an unexpected error');
  return fetchMock;
}

const field = (id: string) => document.getElementById(id);
function type(id: string, value: string) {
  const input = field(id) as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const links = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');

beforeEach(() => {
  vi.stubGlobal('scrollTo', () => {});
  Element.prototype.scrollIntoView = () => {};
  class NoObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', NoObserver);
  vi.stubGlobal(
    'EventSource',
    class {
      close() {}
    },
  );
  vi.stubGlobal('IntersectionObserver', NoObserver);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener() {},
    addEventListener() {},
    removeEventListener() {},
  }));
  seen = [];
  observer = new MutationObserver(() => seen.push(pageText()));
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
});
afterEach(() => {
  observer.disconnect();
  cleanup();
});

describe('the start page of a self-hosted copy', () => {
  it('opens the form for the first account', async () => {
    await open('/', { '/api/auth/user': NOBODY, '/api/public-settings': FIRST });
    await vi.waitFor(() => expect(field('register-email')).not.toBeNull());
    expect(window.location.pathname).toBe('/auth/register');
    expect(pageText()).toContain('This server has no account yet.');
    expect(pageText()).toContain('Use your own email, because you need it to sign in');
    expect(pageText()).not.toMatch(/Google|product news|marketing/i);
  }, 60_000);

  it('opens the sign-in without a sign-up link when sign-up is closed', async () => {
    await open('/', { '/api/auth/user': NOBODY, '/api/public-settings': CLOSED });
    await vi.waitFor(() => expect(field('login-username')).not.toBeNull());
    expect(window.location.pathname).toBe('/auth/login');
    expect(links()).not.toContainEqual(expect.stringContaining('/auth/register'));
  }, 60_000);

  it('opens the sign-in with a sign-up link when the owner opened sign-up', async () => {
    await open('/', { '/api/auth/user': NOBODY, '/api/public-settings': OPEN });
    await vi.waitFor(() => expect(field('login-username')).not.toBeNull());
    expect(links()).toContainEqual(expect.stringContaining('/auth/register'));
  }, 60_000);

  it('opens the page scans for a person who is signed in', async () => {
    await open('/', { '/api/auth/user': ADMIN, '/api/public-settings': CLOSED });
    await vi.waitFor(() => expect(pageText()).toContain('No page scans yet'), { timeout: 20_000 });
    expect(window.location.pathname).toBe('/dashboard/scans');
    expect(document.querySelector('main form')).not.toBeNull();
  }, 60_000);

  // Runs after each page above and below: no text of the cloud, also not for a moment.
  afterEach(() => {
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((text) => CLOUD_WORDS.test(text))).toEqual([]);
  });
});

describe('the sign-up page of a self-hosted copy', () => {
  it('says that sign-up is closed', async () => {
    await open('/auth/register', { '/api/auth/user': NOBODY, '/api/public-settings': CLOSED });
    await vi.waitFor(() => expect(pageText()).toContain('Sign-up is closed on this server.'));
    expect(field('register-email')).toBeNull();
  }, 60_000);

  it('has no line about a new account above the closed sign-up', async () => {
    await open('/auth/register', { '/api/auth/user': NOBODY, '/api/public-settings': CLOSED });
    await vi.waitFor(() => expect(pageText()).toContain('Sign-up is closed on this server.'));
    expect(pageText()).not.toContain('Create an account on this server.');
  }, 60_000);

  it.each([
    ['the request fails', { status: 500, body: { message: 'Failed to fetch public settings' } }],
    ['the server cannot read its database', settings({ firstAccount: false, signupOpen: null })],
  ])(
    'does not say that sign-up is closed when %s',
    async (_name, answer) => {
      for (const path of ['/auth/register', '/auth/login']) {
        await open(path, { '/api/auth/user': NOBODY, '/api/public-settings': answer });
        await vi.waitFor(() =>
          expect(pageText()).toContain('The server did not answer. Reload the page.'),
        );
        expect(pageText()).not.toMatch(/Sign-up is closed|Create an account/);
        cleanup();
      }
    },
    60_000,
  );

  it('says that the first account is there, and opens the app', async () => {
    const routes: Routes = {
      '/api/auth/user': NOBODY,
      '/api/public-settings': FIRST,
      '/api/csrf-token': { body: { csrfToken: 'csrf' } },
      '/api/auth/register': { body: { user: { role: 'admin' } } },
    };
    await open('/auth/register', routes);
    await vi.waitFor(() => expect(field('register-email')).not.toBeNull());
    routes['/api/public-settings'] = CLOSED;
    routes['/api/auth/user'] = ADMIN;
    type('register-username', 'ada');
    type('register-email', 'ada@example.com');
    type('register-password', 'a-long-pass-1!');
    await act(async () => document.querySelector('form')!.requestSubmit());
    await settle();
    expect(pageText()).toContain('Account created!');
    expect(pageText()).not.toContain('Sign-up is closed');
    await vi.waitFor(() => expect(window.location.pathname).toBe('/dashboard/scans'), {
      timeout: 5_000,
    });
    await settle();
  }, 60_000);

  it('does not talk about the first account when there is one', async () => {
    await open('/auth/register', { '/api/auth/user': NOBODY, '/api/public-settings': OPEN });
    await vi.waitFor(() => expect(field('register-email')).not.toBeNull());
    expect(pageText()).not.toMatch(/no account yet|manage this server/);
  }, 60_000);

  it('offers Google when the server has its keys', async () => {
    const google = settings({ firstAccount: false, signupOpen: false, googleSignIn: true });
    await open('/auth/login', { '/api/auth/user': NOBODY, '/api/public-settings': google });
    await vi.waitFor(() => expect(pageText()).toContain('Sign in with Google'));
  }, 60_000);
});

describe('a self-hosted copy without email', () => {
  const NO_EMAIL = settings({ firstAccount: false, signupOpen: false, emailConfigured: false });
  const EMAIL = settings({ firstAccount: false, signupOpen: false, emailConfigured: true });
  const COMMAND = 'docker compose exec app node dist/cli.js reset-password <email>';

  it('"Forgot password" shows the command, and never the form', async () => {
    await open('/forgot-password', { '/api/auth/user': NOBODY, '/api/public-settings': NO_EMAIL });
    await vi.waitFor(() => expect(pageText()).toContain(COMMAND));
    expect(pageText()).toContain('This server cannot send email.');
    expect(pageText()).toContain('Without Docker, run node dist/cli.js reset-password <email>');
    expect(document.querySelector('form')).toBeNull();
    expect(seen.filter((text) => /send you instructions|Send Reset/.test(text))).toEqual([]);
  }, 60_000);

  it('"Forgot password" has the form when the server can send email', async () => {
    await open('/forgot-password', { '/api/auth/user': NOBODY, '/api/public-settings': EMAIL });
    await vi.waitFor(() => expect(field('email')).not.toBeNull());
    expect(pageText()).toContain("we'll send you instructions");
    expect(pageText()).not.toContain(COMMAND);
  }, 60_000);

  it.each([
    [NO_EMAIL, 0],
    [EMAIL, 1],
  ])(
    'account settings offer an alert by email only when it can arrive',
    async (answer, count) => {
      await open('/profile/account', { '/api/auth/user': ADMIN, '/api/public-settings': answer });
      await vi.waitFor(() => expect(pageText()).toContain('are available in GenReady Cloud'));
      expect(pageText().split('Email me when a fix stops working')).toHaveLength(count + 1);
    },
    60_000,
  );

  it.each([
    [NO_EMAIL, 0],
    [EMAIL, 1],
  ])(
    'a new scheduled scan offers an email only when it can arrive',
    async (answer, count) => {
      await open('/scheduled-scans', { '/api/auth/user': ADMIN, '/api/public-settings': answer });
      const add = [...document.querySelectorAll('button')].find(
        (b) => b.textContent === 'Add scan',
      );
      act(() => add!.click());
      await settle();
      expect(pageText()).toContain('Add scheduled scan');
      expect(pageText().split('Email me when done')).toHaveLength(count + 1);
    },
    60_000,
  );
});

describe('the signed-in pages of a self-hosted copy', () => {
  const PAGES = [
    '/dashboard',
    '/dashboard/scans',
    '/domains',
    '/profile',
    '/profile/account',
    '/api-keys',
    '/scheduled-scans',
    '/connected-apps',
    '/docs/api',
    '/docs/mcp',
  ];

  it.each(PAGES)(
    '%s has no upgrade text and no link to a page of the cloud',
    async (path) => {
      await open(path, { '/api/auth/user': ADMIN, '/api/public-settings': CLOSED });
      // An address in an example is not a text of ours.
      const text = pageText().replace(/https?:\/\/\S+|\/blog posts/g, '');
      expect(text.length).toBeGreaterThan(50);
      expect(text.match(new RegExp(`.{0,60}(${CLOUD_WORDS.source}).{0,40}`, 'gi'))).toBeNull();
      const own = links().filter((href) => /^\/(?!\/)/.test(href));
      expect(own.filter((href) => /pricing|blog|help|billing|terms|privacy/.test(href))).toEqual(
        [],
      );
    },
    60_000,
  );

  it('account settings say where the agency features are', async () => {
    await open('/profile/account', { '/api/auth/user': ADMIN, '/api/public-settings': CLOSED });
    await vi.waitFor(() => expect(pageText()).toContain('are available in GenReady Cloud'));
    expect(links()).toContain('mailto:support@genready.ai');
    expect(links()).toContain('https://genready.ai/help');
    expect(pageText()).not.toContain('Email preferences');
  }, 60_000);

  it.each(['/pricing', '/help', '/profile/billing', '/settings/team'])(
    '%s does not exist',
    async (path) => {
      await open(path, { '/api/auth/user': ADMIN, '/api/public-settings': CLOSED });
      expect(pageText()).toContain('Page not found');
      expect(links()).toContain('https://genready.ai/help');
    },
    60_000,
  );
});

describe('the page report of a self-hosted copy without a screenshot service', () => {
  it('has no screenshot box, and never says that a picture loads', async () => {
    const fetchMock = await open(`/dashboard/report/${REPORT_ID}`, {
      '/api/auth/user': ADMIN,
      '/api/public-settings': settings({ screenshotsConfigured: false }),
      [`/api/report/${REPORT_ID}/status`]: { body: { ...REPORT, isOwner: true } },
      [`/api/report/${REPORT_ID}`]: { body: REPORT },
    });
    await vi.waitFor(() => expect(pageText()).toContain('AI Readiness Score'), { timeout: 20_000 });
    await settle();
    expect(document.querySelector('[data-testid="report-screenshot-panel"]')).toBeNull();
    expect(seen.join(' ')).not.toMatch(/Website Screenshot|Loading screenshot/);
    expect(requestedPaths(fetchMock)).not.toContain(`/api/report/${REPORT_ID}/screenshot`);
  }, 60_000);
});

describe('a shared report of a self-hosted copy', () => {
  const shared = {
    '/api/public-settings': CLOSED,
    [`/api/report/${REPORT_ID}/status`]: { body: REPORT },
    [`/api/report/${REPORT_ID}`]: { body: REPORT },
  };

  it('shows a visitor without an account only the report', async () => {
    const fetchMock = await open(`/report/${REPORT_ID}`, { ...shared, '/api/auth/user': NOBODY });
    await vi.waitFor(() => expect(pageText()).toContain('Report from'), { timeout: 20_000 });
    await settle();
    expect(pageText()).toContain('Fix Checklist');
    const paths = requestedPaths(fetchMock);
    expect(paths.filter((path) => /fix-files|screenshot/.test(path))).toEqual([]);
    expect(document.querySelector('[data-testid="input-url"]')).toBeNull();
    expect(document.querySelector('[data-testid="button-download-pdf"]')).toBeNull();
    expect(document.querySelector('[data-testid="fix-files-section"]')).toBeNull();
    expect(pageText()).not.toContain('Recent scans');
    expect(pageText()).not.toMatch(CLOUD_WORDS);
  }, 60_000);

  it('shows a person with an account the scan form and the fix files', async () => {
    const fetchMock = await open(`/report/${REPORT_ID}`, { ...shared, '/api/auth/user': ADMIN });
    await vi.waitFor(() => expect(pageText()).toContain('Your fix files'), { timeout: 20_000 });
    expect(requestedPaths(fetchMock)).toContainEqual(expect.stringContaining('fix-files'));
    expect(document.querySelector('[data-testid="input-url"]')).not.toBeNull();
    expect(pageText()).not.toMatch(CLOUD_WORDS);
  }, 60_000);
});
