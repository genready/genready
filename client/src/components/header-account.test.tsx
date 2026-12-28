import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { Header } from './header';

const auth = vi.hoisted(() => ({
  current: {
    user: null as null | { name: string; email: string; avatar?: string | null },
    isAuthenticated: false,
    isAdmin: false,
    hasCmsAccess: false,
    account: null as null | { role: string; plan: string },
  },
}));

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => auth.current,
  useLogout: () => ({ mutate: () => {}, isPending: false }),
}));
const usageOptions = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('@/hooks/use-usage', () => ({
  useUsage: (options?: { enabled?: boolean }) => {
    usageOptions.calls.push(options);
    // A disabled query sends no request and has no data.
    if (options?.enabled === false) return { data: undefined };
    return { data: auth.current.isAuthenticated ? { plan: 'pro' } : undefined };
  },
}));
vi.mock('@/hooks/use-upgrade-nudge', () => ({ useUpgradeNudgeEnabled: () => false }));
vi.mock('@/hooks/use-domains', () => ({
  useDomainsList: () => ({ data: { domains: [{ id: 1 }] } }),
}));
vi.mock('@/components/signup-prompt-dialog', () => ({ SignupPromptDialog: () => null }));
// Radix renders closed menus as nothing on the server; flatten them so the
// menu items show up in the markup.
vi.mock('@/components/ui/dropdown-menu', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    DropdownMenu: Pass,
    DropdownMenuTrigger: Pass,
    DropdownMenuContent: Pass,
    DropdownMenuItem: Pass,
    DropdownMenuLabel: Pass,
    DropdownMenuSeparator: () => null,
  };
});

function render(): string {
  return renderToString(
    <Router ssrPath="/blog">
      <Header />
    </Router>,
  );
}

function hrefsOf(html: string): string[] {
  return [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]);
}

function signIn(overrides: Partial<typeof auth.current> = {}) {
  auth.current = {
    user: { name: 'Kris', email: 'kris@example.com' },
    isAuthenticated: true,
    isAdmin: false,
    hasCmsAccess: false,
    account: null,
    ...overrides,
  };
}

beforeEach(() => {
  usageOptions.calls = [];
  auth.current = {
    user: null,
    isAuthenticated: false,
    isAdmin: false,
    hasCmsAccess: false,
    account: null,
  };
});

afterEach(() => vi.unstubAllEnvs());

describe('header for a signed-out visitor', () => {
  it('links the product pages, the main pages, a scan and the sign-in', () => {
    const hrefs = hrefsOf(render());
    for (const href of [
      '/ai-bot-visits',
      '/js-rendering',
      '/wordpress',
      '/how-the-score-works',
      '/for-agencies',
      '/pricing',
      '/blog',
      '/help',
      '/#scan',
      '/auth/login',
    ]) {
      expect(hrefs).toContain(href);
    }
  });

  it('marks the page that is open', () => {
    expect(render()).toMatch(/aria-current="page"[^>]*>Blog</);
    expect(render()).not.toMatch(/aria-current="page"[^>]*>Pricing</);
  });

  // The sidebar of a report takes 288 px, so the row of links fits later.
  it('keeps the Menu button longer beside a sidebar', () => {
    const beside = renderToString(
      <Router ssrPath="/report/x">
        <Header hideLogo />
      </Router>,
    );
    expect(beside).toMatch(/<nav[^>]*xl:flex/);
    expect(beside).not.toMatch(/lg:(flex|hidden)/);
    expect(render()).toMatch(/<nav[^>]*lg:flex/);
  });

  it('shows the word Menu on the phone button', () => {
    expect(render()).toMatch(/<button[^>]*data-testid="public-menu-button"[^>]*>.*?Menu<\/button>/);
  });

  it('shows Sign in and no dashboard link', () => {
    const html = render();
    expect(html).toContain('data-testid="button-signin"');
    expect(hrefsOf(html)).not.toContain('/dashboard');
  });
});

describe('header for a signed-in user', () => {
  it('replaces Sign in and Scan a page with Open app', () => {
    signIn();
    const html = render();
    expect(html).not.toContain('data-testid="button-signin"');
    expect(html).toContain('data-testid="header-dashboard-button"');
    expect(html).toContain('Open app');
    expect(html).not.toMatch(/>Dashboard</);
    expect(hrefsOf(html)).toContain('/dashboard');
    expect(hrefsOf(html)).not.toContain('/#scan');
  });

  it('links the account menu to the profile sections and tools', () => {
    signIn();
    const html = render();
    const hrefs = hrefsOf(html);
    for (const href of ['/profile/account', '/profile/billing', '/scheduled-scans', '/api-keys']) {
      expect(hrefs).toContain(href);
    }
    expect(html).toContain('<span>Sign out</span>');
  });

  it('shows the plan, not the role, in the account menu', () => {
    signIn();
    expect(render()).toMatch(/data-testid="account-menu-plan"[^>]*>Pro</);
  });

  it('gives the avatar button an accessible name', () => {
    signIn();
    expect(render()).toContain('aria-label="Open account menu"');
  });

  // The sites picker crowded the header; the dashboard sidebar lists sites.
  it('does not show the sites picker', () => {
    signIn();
    expect(hrefsOf(render())).not.toContain('/domains');
  });

  it('shows the admin link only with CMS access', () => {
    signIn();
    expect(hrefsOf(render())).not.toContain('/admin');
    signIn({ hasCmsAccess: true, isAdmin: true });
    expect(hrefsOf(render())).toContain('/admin');
  });
});

describe('header account menu by role', () => {
  it('shows an owner on an Agency plan Billing and Team', () => {
    signIn({ account: { role: 'owner', plan: 'agency10' } });
    const hrefs = hrefsOf(render());
    expect(hrefs).toContain('/profile/billing');
    expect(hrefs).toContain('/settings/team');
  });

  it('shows a member Team and no Billing', () => {
    signIn({ account: { role: 'member', plan: 'agency10' } });
    const hrefs = hrefsOf(render());
    expect(hrefs).toContain('/settings/team');
    expect(hrefs).not.toContain('/profile/billing');
  });

  it('shows no Team on another plan', () => {
    signIn({ account: { role: 'owner', plan: 'pro3' } });
    expect(hrefsOf(render())).not.toContain('/settings/team');
  });

  it('shows Clients to an owner and a member on an Agency plan only', () => {
    signIn({ account: { role: 'owner', plan: 'agency10' } });
    expect(hrefsOf(render())).toContain('/clients');
    signIn({ account: { role: 'member', plan: 'agency10' } });
    expect(hrefsOf(render())).toContain('/clients');
    signIn({ account: { role: 'owner', plan: 'pro3' } });
    expect(hrefsOf(render())).not.toContain('/clients');
    signIn();
    expect(hrefsOf(render())).not.toContain('/clients');
  });
});

describe('header for a client user on a public page', () => {
  it('shows only Portal and Sign out, with no app link and no plan', () => {
    signIn({ account: { role: 'client', plan: null as unknown as string } });
    const html = render();
    const hrefs = hrefsOf(html);
    expect(hrefs).toContain('/client');
    for (const href of [
      '/dashboard',
      '/profile/account',
      '/profile/billing',
      '/scheduled-scans',
      '/api-keys',
      '/settings/team',
      '/clients',
    ]) {
      expect(hrefs).not.toContain(href);
    }
    expect(html).not.toContain('data-testid="account-menu-plan"');
    expect(html).not.toContain('data-testid="header-dashboard-button"');
    expect(html).not.toContain('Open app');
    expect(html).toContain('Portal');
    expect(html).toContain('Sign out');
  });
});

describe('the usage query of the header', () => {
  it('is off for a client user, so no /api/usage request goes out', () => {
    signIn({ account: { role: 'client', plan: null as unknown as string } });
    render();
    expect(usageOptions.calls.length).toBeGreaterThan(0);
    for (const options of usageOptions.calls) {
      expect(options).toEqual({ enabled: false });
    }
  });

  it('stays on for an owner and for a signed-out visitor', () => {
    signIn({ account: { role: 'owner', plan: 'pro3' } });
    render();
    signIn({ account: null });
    auth.current.isAuthenticated = false;
    render();
    for (const options of usageOptions.calls) {
      expect(options).toEqual({ enabled: true });
    }
  });
});

describe('header of a self-hosted copy', () => {
  it('links its guides and no page that only the cloud has', () => {
    vi.stubEnv('SELF_HOSTED', '1');
    const hrefs = hrefsOf(render());
    expect(hrefs).toContain('/docs/api');
    for (const href of [
      '/pricing',
      '/blog',
      '/for-agencies',
      '/ai-bot-visits',
      '/help',
      '/#scan',
    ]) {
      expect(hrefs).not.toContain(href);
    }
  });
});
