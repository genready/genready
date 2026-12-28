import { expect, type Page } from '@playwright/test';
import type { SitePartName } from '../shared/siteParts';

/**
 * The site that the domain specs read. It must belong to the E2E_STORAGE_STATE
 * account and have a complete site analysis. The e2e test database has
 * hdrobots.com for this. Name the site, not "the first site in the list": other
 * specs add sites, and the list order then changes.
 */
export const FIXTURE_DOMAIN = process.env.E2E_DOMAIN ?? 'hdrobots.com';

/** Opens Overview of the site, or one of its parts. */
export async function openFixtureDomain(page: Page, part?: SitePartName): Promise<void> {
  await page.goto('/dashboard/domains');
  await page.getByRole('link', { name: FIXTURE_DOMAIN, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: FIXTURE_DOMAIN })).toBeVisible();
  if (!part) return;
  await page.goto(`${new URL(page.url()).pathname}/${part}`);
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(FIXTURE_DOMAIN);
}
