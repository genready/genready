import { describe, it, expect } from 'vitest';
import { ApiError } from './queryClient';
import { describeScheduleError } from './schedule-errors';

const limitError = (plan: string, limit: number) =>
  new ApiError(
    402,
    { error: 'scheduled_scan_limit_reached', used: limit, limit, plan } as never,
    'scheduled_scan_limit_reached',
  );

describe('describeScheduleError', () => {
  // The 11th schedule on Pro showed a toast reading "scheduled_scan_limit_reached".
  it('names the plan limit and the way out on Pro', () => {
    const text = describeScheduleError(limitError('pro', 15));
    expect(text).toBe(
      'Your Pro 3 sites plan includes 15 scheduled scans. Delete one to add another, or upgrade to Pro 5 sites for 25.',
    );
  });

  it('offers the next size on legacy Agency', () => {
    expect(describeScheduleError(limitError('agency', 100))).toBe(
      'Your Agency 20 sites plan includes 100 scheduled scans. Delete one to add another, or upgrade to Agency 25 sites for 125.',
    );
  });

  it('offers no upgrade on Agency, the top plan', () => {
    const text = describeScheduleError(limitError('agency50', 250));
    expect(text).toContain('Your Agency 50 sites plan includes 250 scheduled scans');
    expect(text).not.toContain('upgrade');
  });

  it('explains a plan without scheduled scans', () => {
    const err = new ApiError(403, { error: 'scheduled_scans_not_available' } as never, 'x');
    expect(describeScheduleError(err)).toBe('Scheduled scans are part of the paid plans.');
  });

  it('keeps a readable server message and hides unknown codes', () => {
    const readable = new ApiError(
      400,
      { error: 'invalid_url', message: 'Invalid or unsafe URL' } as never,
      'Invalid or unsafe URL',
    );
    expect(describeScheduleError(readable)).toBe('Invalid or unsafe URL');
    const bare = new ApiError(500, { error: 'internal_error' } as never, 'internal_error');
    expect(describeScheduleError(bare)).toBe(
      'Could not create the scheduled scan. Try again in a moment.',
    );
    expect(describeScheduleError(new Error('Network down'))).toBe('Network down');
  });
});
