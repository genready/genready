import { test, expect } from '@playwright/test';

// PREREQUISITE: this spec only exercises the SectionCurationTable branch of
// SiteAnalysisRunnerPanel (client/src/components/site-analysis-runner-panel.tsx).
// That branch only renders when the analysis row has non-null `sections`,
// which server/services/siteAnalysisService.ts only writes when the
// SECTION_ANALYSIS env var is 'on' (it defaults to 'off' in
// ecosystem.config.cjs). Against a server running with the flag off,
// discovery writes `sections: null` and the legacy PageTypeCurationTable
// renders instead - this spec's assertions will time out. Whoever runs this
// needs SECTION_ANALYSIS=on on the target server process.
//
// playwright.config.ts defaults BASE_URL to http://localhost:5000, which on
// the production host is the live PM2 process. This spec is skip-gated
// behind E2E_ENABLED so a bare `npx playwright test` never drives it.

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5000';

test.describe('Section curation', () => {
  test.skip(!process.env.E2E_ENABLED, 'Set E2E_ENABLED=1 and BASE_URL to run E2E tests');

  test('renders sections and starts a section-scoped analysis', async ({ page }) => {
    await page.goto(`${BASE_URL}/domains`);
    const firstDomain = page.locator('a[href^="/domains/"]').first();
    await expect(firstDomain).toBeVisible({ timeout: 5000 });
    await firstDomain.click();

    // domain-dashboard.tsx renders two "Run site analysis" CTAs when a
    // domain has no prior run: the header button (gated on `!isComplete`,
    // which is also true when there's no run yet) and the empty-state
    // button. Both call the same handler, so either works - `.first()`
    // avoids the strict-mode violation from `page.click` matching both.
    await page.locator('text=Run site analysis').first().click();

    // Discovery runs, then the section table renders with a per-section
    // page count (see site-analysis-runner-panel.tsx's "Found N sections
    // across N pages" heading and the table's own "Sections of your site"
    // label in section-curation-table.tsx).
    await expect(page.getByText(/sections of your site/i)).toBeVisible({ timeout: 60_000 });

    // Per-row sample-size inputs carry a stable aria-label of
    // "Sample size for {label}" (section-curation-table.tsx line ~121).
    const sizeInputs = page.locator('input[aria-label^="Sample size for"]');
    await expect(sizeInputs.first()).toBeVisible();

    const sectionLabel = await sizeInputs.first().getAttribute('aria-label');
    const checkbox = page.getByRole('checkbox', {
      name: sectionLabel!.replace('Sample size for ', ''),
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

    await page.click('text=Start analysis');

    // Submitting transitions the run to queued/analyzing, both of which
    // render the "Analyzing…" heading in site-analysis-runner-panel.tsx.
    await expect(page.getByText(/analyzing|queued/i)).toBeVisible({ timeout: 30_000 });
  });
});
