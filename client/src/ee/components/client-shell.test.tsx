// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  stubFetch,
  type Reply,
} from '@/components/search-console/test-utils';
import { csrf, field, sentBodies, setValue } from '@/components/ai-visibility/test-fixtures';

const auth = vi.hoisted(() => ({
  user: { id: 'u1', name: 'Cy Client', email: 'cy@acme.test', hasPassword: true } as Record<
    string,
    unknown
  >,
  finishLogout: vi.fn(),
  logout: vi.fn(),
}));
vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: auth.user, isLoading: false, isAuthenticated: true }),
  useLogout: () => ({ mutate: auth.logout, isPending: false }),
  finishLogout: auth.finishLogout,
}));
const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
// Radix opens a menu on a pointer event that jsdom does not send: flatten it.
vi.mock('@/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    DropdownMenu: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuContent: Pass,
    DropdownMenuItem: ({ children, onSelect }: { children?: ReactNode; onSelect?: () => void }) => (
      <button type="button" onClick={() => onSelect?.()}>
        {children}
      </button>
    ),
  };
});

const { ClientFrame } = await import('./client-shell');
const { ClientHomeContent } = await import('../pages/client-home');

const HOME = '/api/ee/client';
const HEADER = '/api/ee/client/header';
const HEADER_BODY = {
  agency: { label: 'Studio Nord', logo: null, accent: '#0f766e' },
  clientName: 'Acme Ltd',
};
const header = (over: Record<string, unknown> = {}): Reply => ({
  body: { header: { ...HEADER_BODY, ...over } },
});
const home = (over: Record<string, unknown> = {}): Reply => ({
  body: {
    header: HEADER_BODY,
    sites: [
      {
        domainId: '77777777-7777-4777-8777-777777777777',
        hostname: 'acme.test',
        displayName: 'Acme Shop',
        score: 82,
        visibilityPct: 34,
        open: 12,
        fixedInPeriod: 3,
      },
      {
        domainId: '88888888-8888-4888-8888-888888888888',
        hostname: 'blog.acme.test',
        displayName: 'blog.acme.test',
        score: null,
        visibilityPct: null,
        open: 0,
        fixedInPeriod: 0,
      },
    ],
    ...over,
  },
});

async function show(routes: Record<string, Reply> = {}) {
  const mock = stubFetch({ ...csrf, [HEADER]: header(), [HOME]: home(), ...routes });
  await render(
    <ClientFrame>
      <ClientHomeContent />
    </ClientFrame>,
  );
  return mock;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  auth.user = { id: 'u1', name: 'Cy Client', email: 'cy@acme.test', hasPassword: true };
});

describe('ClientShell', () => {
  it('shows the agency, the client and the sites, and GenReady in the footer only', async () => {
    await show();
    const text = pageText();
    expect(text).toContain('Studio Nord');
    expect(text).toContain('Acme Ltd');
    expect(text).toContain('Acme Shop');
    expect(text).toContain('82');
    expect(text).toContain('34%');
    expect(text).toContain('Powered by GenReady');
    expect(text.match(/GenReady/g)).toHaveLength(1);
    for (const word of ['Pricing', 'Upgrade', 'Blog', 'Docs', 'plan']) {
      expect(text).not.toContain(word);
    }
    expect(document.querySelector('footer')?.textContent).toContain('Powered by GenReady');
  });

  it('shows the open issues and the fixes of the last 28 days on each site', async () => {
    await show();
    const rows = [...document.querySelectorAll('[data-testid="portal-site-row"]')].map(
      (r) => r.textContent ?? '',
    );
    expect(rows[0]).toContain('12');
    expect(rows[0]).toContain('3 fixed in 28 days');
    expect(rows[1]).toContain('0');
    expect(rows[1]).toContain('0 fixed in 28 days');
  });

  it('offers the report of the client when a site is shared, and asks the portal route', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const mock = await show({ '/api/ee/client/report.pdf': { body: {} } });
    await click(buttonByName('Download report'));
    expect(mock.mock.calls.some(([u]) => String(u) === '/api/ee/client/report.pdf')).toBe(true);
    expect(saved).toHaveBeenCalledTimes(1);
    saved.mockRestore();
  });

  it('offers no report when no site is shared', async () => {
    await show({ [HOME]: home({ sites: [] }) });
    expect(buttonByName('Download report')).toBeUndefined();
  });

  it('shows the logo of the agency when it has one', async () => {
    await show({
      [HEADER]: header({
        agency: { label: 'Studio Nord', logo: 'https://cdn.example/logo.png', accent: '#0f766e' },
      }),
    });
    const img = document.querySelector('header img');
    expect(img?.getAttribute('src')).toBe('https://cdn.example/logo.png');
    expect(img?.getAttribute('alt')).toBe('Studio Nord');
  });

  it('shows a neutral title and no person name when the agency has no brand name', async () => {
    await show({
      [HEADER]: header({ agency: { label: '', logo: null, accent: '#0f766e' } }),
      [HOME]: home({
        header: { ...HEADER_BODY, agency: { label: '', logo: null, accent: '#0f766e' } },
      }),
    });
    expect(document.querySelector('header')?.textContent).toContain('Client portal');
    const text = pageText();
    expect(text).not.toContain('Studio Nord');
    expect(text).not.toContain('Agency Person');
    expect(text).toContain('The sites that your agency checks for you');
  });

  it('asks the agency, not an empty name, when no site is shared and there is no brand name', async () => {
    const agency = { label: '', logo: null, accent: '#0f766e' };
    await show({
      [HEADER]: header({ agency }),
      [HOME]: home({ sites: [], header: { ...HEADER_BODY, agency } }),
    });
    expect(pageText()).toContain('Ask your agency to add one.');
  });

  it('shows the logo with a neutral alt text when there is no brand name', async () => {
    await show({
      [HEADER]: header({
        agency: { label: '', logo: 'https://cdn.example/logo.png', accent: '#0f766e' },
      }),
    });
    const img = document.querySelector('header img');
    expect(img?.getAttribute('src')).toBe('https://cdn.example/logo.png');
    expect(img?.getAttribute('alt')).toBe('Client portal');
  });

  it('puts the accent of the agency in a CSS variable and drops a bad value', async () => {
    await show();
    const root = document.querySelector<HTMLElement>('[style*="--portal-accent"]');
    expect(root?.style.getPropertyValue('--portal-accent')).toBe('#0f766e');
    cleanup();
    await show({
      [HEADER]: header({
        agency: { label: 'Studio Nord', logo: null, accent: 'red; background: url(x)' },
      }),
    });
    expect(
      document
        .querySelector<HTMLElement>('[style*="--portal-accent"]')
        ?.style.getPropertyValue('--portal-accent'),
    ).toBe('#0f172a');
  });

  it('asks the portal routes only, never an app route that a client login cannot read', async () => {
    const mock = await show();
    const paths = mock.mock.calls.map(([u]) => new URL(String(u), 'http://x').pathname);
    expect(paths.filter((p) => p !== '/api/csrf-token')).toEqual([HEADER, HOME]);
  });

  it('loads the header only around a page that is not the home, never the site list', async () => {
    const mock = stubFetch({ ...csrf, [HEADER]: header(), [HOME]: home() });
    await render(
      <ClientFrame>
        <p>A site page</p>
      </ClientFrame>,
    );
    expect(pageText()).toContain('Studio Nord');
    expect(pageText()).toContain('A site page');
    const paths = mock.mock.calls.map(([u]) => new URL(String(u), 'http://x').pathname);
    expect(paths.filter((p) => p !== '/api/csrf-token')).toEqual([HEADER]);
  });

  it('shows the message of the server when the portal is off, with a way to sign out', async () => {
    await show({
      [HEADER]: {
        status: 403,
        body: {
          code: 'CLIENT_ACCESS_OFF',
          message: 'The client portal of this agency is off. Ask the agency to turn it on again.',
        },
      },
    });
    expect(pageText()).toContain('The client portal of this agency is off.');
    await click(buttonByName('Sign out'));
    expect(auth.logout).toHaveBeenCalled();
  });

  it('changes the password through the account route', async () => {
    const mock = await show({ '/api/profile/change-password': { body: { message: 'ok' } } });
    await click(buttonByName('Change password'));
    await setValue(field('Current password'), 'Old-pass-1!');
    await setValue(field('New password'), 'New-pass-2!');
    await setValue(field('Repeat the new password'), 'New-pass-2!');
    const submit = [...document.querySelectorAll('button')].filter(
      (b) => b.textContent?.trim() === 'Change password' && b.type === 'submit',
    )[0];
    await click(submit);
    expect(sentBodies(mock, '/api/profile/change-password')).toEqual([
      { currentPassword: 'Old-pass-1!', newPassword: 'New-pass-2!' },
    ]);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Password changed' }));
  });

  it('refuses a new password that does not match the repeat', async () => {
    const mock = await show();
    await click(buttonByName('Change password'));
    await setValue(field('Current password'), 'Old-pass-1!');
    await setValue(field('New password'), 'New-pass-2!');
    await setValue(field('Repeat the new password'), 'Other-pass-3!');
    const submit = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Change password' && b.type === 'submit',
    );
    await click(submit);
    expect(pageText()).toContain('The new passwords do not match.');
    expect(sentBodies(mock, '/api/profile/change-password')).toEqual([]);
  });

  it('shows no Change password to an account without a password', async () => {
    auth.user = { id: 'u1', name: 'Cy', email: 'cy@acme.test', hasPassword: false };
    await show();
    expect(buttonByName('Change password')).toBeUndefined();
    expect(buttonByName('Leave')).toBeDefined();
  });

  it('leaves the portal after a confirm and signs the browser out', async () => {
    const mock = await show({ '/api/ee/team/leave': { body: {} } });
    await click(buttonByName('Leave'));
    expect(pageText()).toContain('Leave the client portal?');
    const sent = () =>
      mock.mock.calls.filter(
        ([u, i]) => String(u) === '/api/ee/team/leave' && i?.method === 'POST',
      );
    expect(sent()).toHaveLength(0);
    const buttons = [...document.querySelectorAll('[role="alertdialog"] button')];
    await click(buttons.find((b) => b.textContent === 'Leave'));
    expect(sent()).toHaveLength(1);
    expect(auth.finishLogout).toHaveBeenCalled();
  });

  it('signs out', async () => {
    await show();
    await click(buttonByName('Sign out'));
    expect(auth.logout).toHaveBeenCalled();
  });
});
