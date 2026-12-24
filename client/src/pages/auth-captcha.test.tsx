// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { Router } from 'wouter';
import {
  cleanup,
  render,
  requestedPaths,
  settle,
  stubFetch,
  type Reply,
} from '../components/search-console/test-utils';

vi.mock('@marsidev/react-turnstile', async () => {
  const { forwardRef } = await import('react');
  return {
    Turnstile: forwardRef<HTMLDivElement, { siteKey: string }>(({ siteKey }, ref) => (
      <div ref={ref} data-captcha={siteKey} />
    )),
  };
});

import AuthPage from './auth';
import ForgotPasswordPage from './forgot-password';
import ResetPasswordPage from './reset-password';

/** The key in the code: the form of the cloud used it before the server sent one. */
const BUILT_IN_KEY = '0x4AAAAAAB8wzCT2axbaBqkA';
const SERVER_KEY = '0x4AAAAAAAserver-key';

const PAGES: [string, string, () => ReactElement][] = [
  ['sign-in', '/auth/login', () => <AuthPage />],
  ['sign-up', '/auth/register', () => <AuthPage />],
  ['forgot password', '/forgot-password', () => <ForgotPasswordPage />],
  ['reset password', '/reset-password?token=t1', () => <ResetPasswordPage />],
];

const cloud = (turnstileSiteKey: string | null): Reply => ({
  body: { upgradeNudgeEnabled: true, selfHosted: false, signupOpen: true, turnstileSiteKey },
});
const selfHosted = (turnstileSiteKey: string | null): Reply => ({
  body: { upgradeNudgeEnabled: true, selfHosted: true, signupOpen: false, turnstileSiteKey },
});

const OK: Reply = { body: { csrfToken: 'csrf', message: 'ok' } };

async function open(path: string, page: () => ReactElement, settings: Reply) {
  window.history.pushState({}, '', path);
  const fetchMock = stubFetch({
    '/api/public-settings': settings,
    '/api/csrf-token': OK,
    '/api/auth/request-reset': OK,
    '/api/auth/reset-password': OK,
  });
  const host = await render(<Router>{page()}</Router>);
  return { host, fetchMock };
}

const captcha = (host: Element) =>
  host.querySelector('[data-captcha]')?.getAttribute('data-captcha') ?? null;

function type(host: Element, selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit(host: Element) {
  act(() => {
    host
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(PAGES)('the CAPTCHA on the %s page', (_name, path, page) => {
  it('in the cloud uses the key from the server', async () => {
    const { host } = await open(path, page, cloud(SERVER_KEY));
    expect(captcha(host)).toBe(SERVER_KEY);
  });

  it('in the cloud uses the built-in key when the server has none', async () => {
    const { host } = await open(path, page, cloud(null));
    expect(captcha(host)).toBe(BUILT_IN_KEY);
  });

  it.each([
    ['fails', { status: 500, body: { message: 'Failed to fetch public settings' } }],
    ['comes from an older server', { body: { upgradeNudgeEnabled: true } }],
  ])('uses the built-in key when the request %s', async (_case, reply) => {
    const { host } = await open(path, page, reply);
    expect(captcha(host)).toBe(BUILT_IN_KEY);
  });

  it('is off in a self-hosted copy without keys', async () => {
    const { host } = await open(path, page, selfHosted(null));
    expect(captcha(host)).toBeNull();
  });

  it('is on in a self-hosted copy with keys', async () => {
    const { host } = await open(path, page, selfHosted(SERVER_KEY));
    expect(captcha(host)).toBe(SERVER_KEY);
  });

  it('loads nothing from Cloudflare before the server has answered', async () => {
    window.history.pushState({}, '', path);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    );
    expect(captcha(await render(<Router>{page()}</Router>))).toBeNull();
  });
});

describe('a request that never ends', () => {
  it('is stopped, and then the built-in key is used', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ),
    );
    window.history.pushState({}, '', '/auth/register');
    const host = await render(
      <Router>
        <AuthPage />
      </Router>,
    );
    expect(captcha(host)).toBeNull();
    act(() => limit.abort());
    await settle();
    expect(captcha(host)).toBe(BUILT_IN_KEY);
    timeout.mockRestore();
  });
});

describe('the password forms without a CAPTCHA token', () => {
  it('in the cloud ask for the CAPTCHA and send nothing', async () => {
    const { host, fetchMock } = await open('/forgot-password', PAGES[2][2], cloud(SERVER_KEY));
    type(host, 'input[type="email"]', 'kris@example.com');
    await submit(host);
    expect(host.textContent).toContain('Please complete the security verification.');
    expect(requestedPaths(fetchMock)).not.toContain('/api/auth/request-reset');
  });

  it('in a self-hosted copy without keys send the forgot password form', async () => {
    const { host, fetchMock } = await open('/forgot-password', PAGES[2][2], selfHosted(null));
    type(host, 'input[type="email"]', 'kris@example.com');
    await submit(host);
    expect(requestedPaths(fetchMock)).toContain('/api/auth/request-reset');
  });

  it('in a self-hosted copy without keys send the new password', async () => {
    const { host, fetchMock } = await open(
      '/reset-password?token=t1',
      PAGES[3][2],
      selfHosted(null),
    );
    for (const input of host.querySelectorAll('input[type="password"]')) {
      type(host, `#${input.id}`, 'Str0ng!word');
    }
    await submit(host);
    expect(requestedPaths(fetchMock)).toContain('/api/auth/reset-password');
  });
});
