import { describe, it, expect, vi } from 'vitest';
import { estimateStartSeconds } from './queuePlace';

vi.mock('../../db', () => ({ db: {} }));

describe('estimated wait before a queued scan starts', () => {
  it('frees a place every typical scan time divided by the scans that run at once', () => {
    // 3 scans at once, 18 s each: a place frees about every 6 s.
    expect(estimateStartSeconds(1, 3, 18)).toBe(6);
    expect(estimateStartSeconds(4, 3, 18)).toBe(24);
  });

  it('never says 0 seconds: the scan has not started yet', () => {
    expect(estimateStartSeconds(1, 3, 1)).toBe(1);
  });

  it('treats a capacity below 1 as 1', () => {
    expect(estimateStartSeconds(2, 0, 10)).toBe(20);
  });
});
