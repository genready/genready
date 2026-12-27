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

// The real function runs unless a test gives a key. turnstile-site-key.test.ts tests it.
const source = vi.hoisted(() => ({ key: undefined as string | null | undefined }));
vi.mock('../lib/turnstile-site-key', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/turnstile-site-key')>();
  return {
    readTurnstileSiteKey: () =>
      source.key === undefined ? real.readTurnstileSiteKey() : source.key,
  };
});

import AuthPage from './auth';
import ForgotPasswordPage from './forgot-password';
import ResetPasswordPage from './reset-password';

/** The key of the cloud. It is in the code. */
const BUILT_IN_KEY = '0x4AAAAAAB8wzCT2axbaBqkA';
const OWN_KEY = '0x4AAAAAAAown-key';

const PAGES: [string, string, () => ReactElement][] = [
  ['sign-in', '/auth/login', () => <AuthPage />],
  ['sign-up', '/auth/register', () => <AuthPage />],
  ['forgot password', '/forgot-password', () => <ForgotPasswordPage />],
  ['reset password', '/reset-password?token=t1', () => <ResetPasswordPage />],
];

const OK: Reply = { body: { csrfToken: 'csrf', message: 'ok' } };

async function open(path: string, page: () => ReactElement) {
  window.history.pushState({}, '', path);
  const fetchMock = stubFetch({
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
  source.key = undefined;
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(PAGES)('the CAPTCHA on the %s page', (_name, path, page) => {
  it('is there at once in the cloud, with the built-in key and without a request', async () => {
    window.history.pushState({}, '', path);
    const fetchMock = vi.fn((_input: unknown) => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    expect(captcha(await render(<Router>{page()}</Router>))).toBe(BUILT_IN_KEY);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).not.toContain(
      '/api/public-settings',
    );
  });

  it('is off in a copy without a key', async () => {
    source.key = null;
    expect(captcha((await open(path, page)).host)).toBeNull();
  });

  it('uses the key of the copy', async () => {
    source.key = OWN_KEY;
    expect(captcha((await open(path, page)).host)).toBe(OWN_KEY);
  });
});

describe('the password forms without a CAPTCHA token', () => {
  it('in the cloud ask for the CAPTCHA and send nothing', async () => {
    const { host, fetchMock } = await open('/forgot-password', PAGES[2][2]);
    type(host, 'input[type="email"]', 'kris@example.com');
    await submit(host);
    expect(host.textContent).toContain('Please complete the security verification.');
    expect(requestedPaths(fetchMock)).not.toContain('/api/auth/request-reset');
  });

  it('in a copy without a key send the forgot password form', async () => {
    source.key = null;
    const { host, fetchMock } = await open('/forgot-password', PAGES[2][2]);
    type(host, 'input[type="email"]', 'kris@example.com');
    await submit(host);
    expect(requestedPaths(fetchMock)).toContain('/api/auth/request-reset');
  });

  it('say why no email comes when this network had its requests', async () => {
    source.key = null;
    const { host } = await open('/forgot-password', PAGES[2][2]);
    const message = 'Too many requests from your network. Try again in 1 hour.';
    stubFetch({
      '/api/csrf-token': OK,
      '/api/auth/request-reset': { status: 429, body: { message } },
    });
    type(host, 'input[type="email"]', 'kris@example.com');
    await submit(host);
    expect(host.textContent).toContain(message);
    expect(host.textContent).not.toContain('Check your inbox');
    // The form stays, for another try later.
    expect(host.querySelector('form')).not.toBeNull();
  });

  it('in a copy without a key send the new password', async () => {
    source.key = null;
    const { host, fetchMock } = await open('/reset-password?token=t1', PAGES[3][2]);
    for (const input of host.querySelectorAll('input[type="password"]')) {
      type(host, `#${input.id}`, 'Str0ng!word');
    }
    await submit(host);
    expect(requestedPaths(fetchMock)).toContain('/api/auth/reset-password');
  });
});
