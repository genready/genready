// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import type { FixImpact, FixMarker } from '@shared/searchConsoleTypes';
import { cleanup, ok, pageText, planRequired, render, stubFetch, type Reply } from './test-utils';

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }));

const { FixImpactDialog } = await import('./fix-impact-dialog');

const DOMAIN = '33333333-3333-4333-8333-333333333333';
const FIX = `/api/domains/${DOMAIN}/search-console/fixes/f1`;

const marker: FixMarker = {
  date: '2026-11-05',
  fixes: [
    { findingId: 'f1', ruleId: 'content.entities.thin', primaryUrl: 'https://example.com/pricing' },
  ],
};

const full: FixImpact = {
  status: 'ok',
  level: 'page',
  daysAfter: 28,
  before: { ai: { clicks: 4, impressions: 100 }, web: { clicks: 50, impressions: 2000 } },
  after: { ai: { clicks: 9, impressions: 180 }, web: { clicks: 61, impressions: 2300 } },
};

async function open(reply: Reply) {
  stubFetch({ [FIX]: reply });
  await render(<FixImpactDialog domainId={DOMAIN} marker={marker} onOpenChange={() => {}} />);
}

afterEach(cleanup);

describe('FixImpactDialog', () => {
  it('shows the rule, the page and the numbers before and after', async () => {
    await open(ok(full));
    const text = pageText();
    expect(text).toContain('Fixes verified on 5 Nov 2026');
    expect(text).toContain('Facts & Details');
    expect(text).toContain('/pricing');
    expect(text).toContain('Before (28 days)');
    expect(text).toContain('After (28 days)');
    expect(text).toContain('9 clicks, 180 impressions');
    expect(text).toContain('61 clicks, 2,300 impressions');
  });

  it('says how many days have passed while the after window is open', async () => {
    await open(ok({ ...full, daysAfter: 10 }));
    expect(pageText()).toContain('10 days after the fix so far.');
    expect(pageText()).toContain('After (10 days)');
  });

  it('shows the not available text for not_available', async () => {
    await open(
      ok({
        status: 'not_available',
        reason: 'outside_window',
        level: 'page',
        daysAfter: 28,
        before: { ai: null, web: null },
        after: { ai: null, web: null },
      }),
    );
    expect(pageText()).toContain('Numbers are not available for this fix.');
    expect(pageText()).toContain('Page numbers are not available for fixes older than 16 months.');
  });

  it('explains missing AI numbers before Google had AI data', async () => {
    await open(
      ok({ ...full, reason: 'before_ai_data', before: { ai: null, web: full.before.web } }),
    );
    expect(pageText()).toContain('AI data starts on 18 May 2026.');
    expect(pageText()).toContain('Not available');
  });

  it('shows not available for a side the stored history does not cover', async () => {
    await open(
      ok({
        ...full,
        level: 'site',
        reason: 'history_incomplete',
        before: { ai: null, web: null },
      }),
    );
    const text = pageText();
    expect(text).toContain('Not available');
    expect(text).toContain('GenReady has not stored Google data for the whole window yet.');
    expect(text).toContain('61 clicks, 2,300 impressions');
  });

  it('notes when the AI numbers cover the whole property', async () => {
    await open(
      ok({ ...full, level: 'site', property: 'sc-domain:example.com', aiScopeWholeProperty: true }),
    );
    expect(pageText()).toContain('AI numbers cover the whole property sc-domain:example.com.');
  });

  it('explains missing AI numbers for a single page', async () => {
    await open(ok({ ...full, reason: 'ai_page_unsupported' }));
    expect(pageText()).toContain('Google does not give AI numbers for a single page.');
  });

  it('says when Google data could not be loaded', async () => {
    await open(ok({ ...full, status: 'error' }));
    expect(pageText()).toContain('Could not load Google data. Try again later.');
  });

  it('says the before and after is a paid feature on PLAN_REQUIRED', async () => {
    await open(planRequired);
    expect(pageText()).toContain('part of the paid plans');
  });
});
