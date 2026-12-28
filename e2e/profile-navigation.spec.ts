import { test, expect } from '@playwright/test';

// The way into the app and to the account.
//
// All signed-in pages are flat routes in one layout, so every link of the sidebar
// is an absolute address. The dashboard was a nested router before: it put
// `/dashboard` in front of each link, and "Profile" opened a blank page.

test.describe('Dashboard auth guard', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

  // This block must be unauthenticated regardless of any storageState the
  // config applies, so we can observe the redirect. `undefined` does not
  // clear the project's storageState: an empty state does.
  test.use({ storageState: { cookies: [], origins: [] } });

  test('unauthenticated visit to /dashboard redirects to the login page', async ({ page }) => {
    await page.goto('/dashboard');

    // The sign-in page is not below /dashboard.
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

  test('the Account link of the sidebar opens the Profile page', async ({ page }) => {
    await page.goto('/dashboard');

    const profileLink = page.getByTestId('sidebar-user-profile');
    await expect(profileLink).toBeVisible({ timeout: 10000 });
    await profileLink.click();

    await page.waitForURL((url) => url.pathname === '/profile', { timeout: 10000 });
    expect(new URL(page.url()).pathname).toBe('/profile');

    await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  });
});
