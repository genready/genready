import { expect, type Page } from '@playwright/test';

/**
 * The site that the domain specs read. It must belong to the E2E_STORAGE_STATE
 * account and have a complete site analysis. The e2e test database has
 * hdrobots.com for this. Name the site, not "the first site in the list": other
 * specs add sites, and the list order then changes.
 */
export const FIXTURE_DOMAIN = process.env.E2E_DOMAIN ?? 'hdrobots.com';

export async function openFixtureDomain(page: Page): Promise<void> {
  await page.goto('/domains');
  // The sidebar lists the same sites, so more than one link can match.
  await page.getByRole('link', { name: FIXTURE_DOMAIN, exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: FIXTURE_DOMAIN })).toBeVisible();
}
