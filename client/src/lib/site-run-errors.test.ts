import { describe, it, expect } from 'vitest';
import { ApiError } from './queryClient';
import { describeSiteRunError } from './site-run-errors';

const now = new Date('2026-10-07T12:00:00Z');
const err = (body: Record<string, unknown>, status = 429) =>
  new ApiError(status, body, String(body.error ?? ''));

describe('describeSiteRunError', () => {
  it('names the day the weekly limit lifts', () => {
    const nextAvailable = '2026-10-13T17:59:26.236Z';
    const text = describeSiteRunError(err({ error: 'weekly_cap_reached', nextAvailable }), now);
    expect(text).toMatch(/^Your plan includes one analysis per site each week\. You can run/);
    // The day in the viewer's time zone: 17:59Z is already 14 October east of
    // UTC+6, so a fixed "13" failed there.
    expect(text).toContain(String(new Date(nextAvailable).getDate()));
  });

  it('leaves out a date it cannot use', () => {
    expect(
      describeSiteRunError(err({ error: 'weekly_cap_reached', nextAvailable: null }), now),
    ).toBe('Your plan includes one analysis per site each week.');
  });

  it('tells a Free user the feature needs a paid plan', () => {
    expect(describeSiteRunError(err({ error: 'plan_does_not_include_site_analysis' }), now)).toBe(
      'Full-site analysis is part of the Pro and Agency plans.',
    );
  });

  it('never shows a raw code or stack', () => {
    expect(describeSiteRunError(err({ error: 'invalid input' }, 400), now)).toBe(
      'The analysis did not start. Try again in a moment.',
    );
    expect(describeSiteRunError(new TypeError('Failed to fetch'), now)).toBe(
      'The analysis did not start. Try again in a moment.',
    );
  });

  it('explains the re-scan limits', () => {
    expect(describeSiteRunError(err({ error: 'rescan_daily_cap_reached' }), now)).toMatch(
      /10 times a day/,
    );
    expect(describeSiteRunError(err({ error: 'run_in_progress' }, 409), now)).toBe(
      'An analysis of this site is running. Re-scan when it finishes.',
    );
  });
});
