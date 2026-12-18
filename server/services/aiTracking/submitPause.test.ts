import { afterEach, describe, expect, it } from 'vitest';
import { pauseSubmits, resetSubmitPause, submitsPaused } from './submitPause';

afterEach(resetSubmitPause);

describe('the submit pause', () => {
  it('lasts until the end of the UTC day', () => {
    const morning = new Date('2026-12-18T05:01:00Z');
    expect(submitsPaused(morning)).toBe(false);
    pauseSubmits(morning);
    expect(submitsPaused(new Date('2026-12-18T23:59:00Z'))).toBe(true);
    expect(submitsPaused(new Date('2026-12-19T00:00:00Z'))).toBe(false);
  });
});
