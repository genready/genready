import { test, expect, type Response } from '@playwright/test';
import { FIXTURE_DOMAIN } from './fixtures';

// Adds a site through "Analyze a full site", waits for discovery, checks the
// section table, and starts the analysis. Then it pauses the run and deletes
// the site it added.
//
// Setup:
//   E2E_ENABLED=1
//   BASE_URL=<server>
//   E2E_STORAGE_STATE=<saved logged-in state>
//   E2E_CURATION_DOMAIN=<hostname>
//
// The hostname must be a site you own: the test starts a real analysis of it.
// The account must not have the site yet, and it must be allowed to start a
// full analysis now. Pro and Agency allow one per site in 7 days, and a
// deleted site still counts, so a second run within 7 days needs another
// hostname or an account on the internal plan. Do not use the fixture site
// (E2E_DOMAIN): the report specs need its complete run.
//
// The section table renders only when SECTION_ANALYSIS is 'on' on the server
// (ecosystem.config.cjs sets it for production). With it off, discovery writes
// `sections: null` and the older page table renders instead.
//
// playwright.config.ts defaults BASE_URL to http://localhost:5000, which on
// the production host is the live PM2 process. Point BASE_URL at a server on
// the e2e test database.

const CURATION_DOMAIN = process.env.E2E_CURATION_DOMAIN;

function isPost(response: Response, path: RegExp): boolean {
  return response.request().method() === 'POST' && path.test(new URL(response.url()).pathname);
}

/** The site and run this test added, for the cleanup. */
let added: { domainId?: string; runId?: string } = {};

test.describe('Section curation', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');
  test.skip(!process.env.E2E_STORAGE_STATE, 'Set E2E_STORAGE_STATE: adding a site needs a login');
  test.skip(!CURATION_DOMAIN, 'Set E2E_CURATION_DOMAIN to a site the test may add and analyze');
  test.skip(
    CURATION_DOMAIN === FIXTURE_DOMAIN,
    'E2E_CURATION_DOMAIN must differ from the fixture site',
  );

  test.beforeEach(() => {
    added = {};
  });

  test.afterEach(async ({ page }) => {
    if (!added.domainId) return;
    const csrf = await page.request.get('/api/csrf-token');
    const headers = { 'x-csrf-token': (await csrf.json()).csrfToken as string };
    // Pause first, so the run stops fetching the site. It answers 400 when
    // the run is not running, which is fine here.
    if (added.runId) {
      await page.request.post(`/api/site-analyses/${added.runId}/pause`, { headers });
    }
    await page.request.delete(`/api/domains/${added.domainId}`, { headers });
  });

  test('adds a site, renders its sections and starts an analysis', async ({ page }) => {
    // Discovery fetches the real site, so it takes longer than the default 30 s.
    test.setTimeout(120_000);

    await page.goto('/domains');
    await page.getByRole('button', { name: 'Analyze a full site' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Analyze a full site' });
    await dialog.getByPlaceholder('example.com').fill(CURATION_DOMAIN ?? '');
    const addResponse = page.waitForResponse((r) => isPost(r, /^\/api\/domains$/));
    const startResponse = page.waitForResponse((r) =>
      isPost(r, /^\/api\/domains\/[^/]+\/site-analyses$/),
    );
    await dialog.getByRole('button', { name: 'Analyze site' }).click();

    // Adding the site starts discovery and opens the run page. Check both
    // answers: when the start is refused, the page opens the site without a
    // run and does not say why.
    const add = await addResponse;
    expect(add.status(), 'add the site (409: the account has it already)').toBe(201);
    added.domainId = (await add.json()).domain.id;
    const start = await startResponse;
    expect(start.status(), 'start the analysis (429: one full run per site in 7 days)').toBe(202);
    added.runId = (await start.json()).siteAnalysisId;
    await page.waitForURL(/\/domains\/[0-9a-f-]{36}\/analyze\?sa=/, { timeout: 15_000 });

    // Discovery runs, then the section table renders with its sampling
    // explanation above the rows (section-curation-table.tsx).
    await expect(page.getByTestId('sampling-explanation')).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole('heading', { name: /^Found \d+ sections? across/ })).toBeVisible();

    // Per-row sample-size inputs carry a stable aria-label of
    // "Pages to scan in {label}, of {total}" (section-curation-table.tsx).
    const sizeInputs = page.locator('input[aria-label^="Pages to scan in "]');
    await expect(sizeInputs.first()).toBeVisible();

    const sectionLabel = await sizeInputs.first().getAttribute('aria-label');
    const checkbox = page.getByRole('checkbox', {
      name: (sectionLabel ?? '').replace(/^Pages to scan in /, '').replace(/, of [\d,]+$/, ''),
      // "Blog posts" must not also match "Blog posts - Blog".
      exact: true,
    });

    // The input is disabled while its section is deselected - clamping only
    // applies to an active, editable input, so make sure the section is
    // selected (defaultSelectedSignatures pre-selects non-utility sections,
    // but don't depend on that default holding for the first row forever).
    if (!(await checkbox.isChecked())) {
      await checkbox.check();
    }

    // Clamping: a value above the section's total page count is corrected
    // on change (clampSampleSize in section-curation-utils.ts).
    await sizeInputs.first().fill('99999');
    await sizeInputs.first().blur();
    await expect(sizeInputs.first()).not.toHaveValue('99999');

    await page.getByRole('button', { name: 'Start analysis' }).click();

    // Submitting moves the run to queued, then analyzing. Both render the
    // "Analyzing…" heading in site-analysis-runner-panel.tsx.
    await expect(page.getByRole('heading', { name: 'Analyzing…' })).toBeVisible({
      timeout: 30_000,
    });
  });
});
