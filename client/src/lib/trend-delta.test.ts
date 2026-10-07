import { describe, it, expect } from 'vitest';
import { describeTrendDelta } from './trend-delta';

describe('describeTrendDelta', () => {
  it('renders nothing for the first column (no previous point)', () => {
    const result = describeTrendDelta(undefined, { value: 5, extrapolated: false });
    expect(result).toEqual({ label: '', color: 'text-gray-400', suppressed: false });
  });

  it('renders a red increase when the regime is unchanged', () => {
    const result = describeTrendDelta(
      { value: 10, extrapolated: false },
      { value: 15, extrapolated: false },
    );
    expect(result).toEqual({ label: '+5', color: 'text-red-600', suppressed: false });
  });

  it('renders a green decrease when the regime is unchanged', () => {
    const result = describeTrendDelta(
      { value: 15, extrapolated: false },
      { value: 10, extrapolated: false },
    );
    expect(result).toEqual({ label: '-5', color: 'text-emerald-700', suppressed: false });
  });

  it('renders blank, not a zero, for a genuine no-change within the same regime', () => {
    const result = describeTrendDelta(
      { value: 10, extrapolated: true },
      { value: 10, extrapolated: true },
    );
    expect(result).toEqual({ label: '', color: 'text-gray-400', suppressed: false });
  });

  it('suppresses the comparison when the regime flips extrapolated -> measured', () => {
    const result = describeTrendDelta(
      { value: 10, extrapolated: true },
      { value: 10, extrapolated: false },
    );
    expect(result.suppressed).toBe(true);
    expect(result.label).not.toBe('');
  });

  it('suppresses the comparison when the regime flips measured -> extrapolated', () => {
    const result = describeTrendDelta(
      { value: 10, extrapolated: false },
      { value: 10, extrapolated: true },
    );
    expect(result.suppressed).toBe(true);
  });

  // The finding's own reproduction: a section-scoped run reports an
  // extrapolated meta_description count of 1240, then a targeted
  // fix-verification run measures 6 on the pages actually re-checked. The
  // old behavior rendered a green -1234, implying a fix landed on 1,234
  // pages nobody re-scanned. This must never happen: any regime change
  // must suppress the delta regardless of which direction the value moved.
  it('suppresses the dangerous 1240 -> 6 extrapolated-to-measured case rather than showing a green -1234', () => {
    const result = describeTrendDelta(
      { value: 1240, extrapolated: true },
      { value: 6, extrapolated: false },
    );
    expect(result.suppressed).toBe(true);
    expect(result.label).not.toBe('-1234');
    expect(result.color).not.toBe('text-emerald-700');
  });

  it('a suppressed comparison is visibly distinct from a real zero-change comparison', () => {
    const zero = describeTrendDelta(
      { value: 10, extrapolated: false },
      { value: 10, extrapolated: false },
    );
    const suppressed = describeTrendDelta(
      { value: 10, extrapolated: true },
      { value: 10, extrapolated: false },
    );
    expect(zero.label).not.toBe(suppressed.label);
    expect(zero.suppressed).toBe(false);
    expect(suppressed.suppressed).toBe(true);
  });
});
