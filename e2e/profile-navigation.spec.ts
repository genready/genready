import { test, expect } from '@playwright/test';

// Regression coverage for the `/dashboard` nested-router links.
//
// Root cause (fixed): AnalysisSidebar renders inside the `<Route path="/dashboard" nest>`
// router, which gives every base-relative <Link> a `/dashboard` base. So
// <Link href="/profile"> resolved to `/dashboard/profile` - a path with no
// matching nested route - and the main content rendered blank while the sidebar
// stayed. The sidebar links now use wouter's `~` prefix to escape the nest and
// reach the top-level `/profile` and `/auth` routes.

test.describe('Dashboard auth guard', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

  // This block must be unauthenticated regardless of any storageState the
  // config applies, so we can observe the redirect. `undefined` does not
  // clear the project's storageState: an empty state does.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('unauthenticated visit to /dashboard redirects to the login page', async ({ page }) => {
    await page.goto('/dashboard');

    // The guard sends us to the top-level /auth/login, NOT /dashboard/auth/login.
    await page.waitForURL((url) => url.pathname.startsWith('/auth'), { timeout: 10000 });
    expect(page.url()).not.toContain('/dashboard/auth');
    await expect(page.getByTestId('button-login')).toBeVisible();
  });
});

test.describe('Sidebar profile navigation', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');
  test.skip(
    !process.env.E2E_STORAGE_STATE,
    'Set E2E_STORAGE_STATE to a saved authenticated storageState JSON to run',
  );

  test('clicking the sidebar profile link opens the top-level Profile page', async ({ page }) => {
    await page.goto('/dashboard');

    const profileLink = page.getByTestId('sidebar-user-profile');
    await expect(profileLink).toBeVisible({ timeout: 10000 });
    await profileLink.click();

    // Must land on the standalone top-level /profile route (pathname exactly
    // `/profile`), never the swallowed-by-the-nest `/dashboard/profile`.
    await page.waitForURL((url) => url.pathname === '/profile', { timeout: 10000 });
    expect(new URL(page.url()).pathname).toBe('/profile');

    // The Profile page actually rendered - it was blank before the fix.
    await expect(page.getByTestId('text-profile-title')).toBeVisible();
  });
});
