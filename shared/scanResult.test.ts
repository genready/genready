import { describe, expect, it } from 'vitest';
import { hasScanResult, unscannedPagesText } from './scanResult';

describe('hasScanResult', () => {
  it('reads the state of the report, not its score', () => {
    expect(hasScanResult({ status: 'complete' })).toBe(true);
    for (const status of ['failed', 'cancelled', 'processing', 'queued']) {
      expect(hasScanResult({ status })).toBe(false);
    }
    expect(hasScanResult(null)).toBe(false);
    expect(hasScanResult(undefined)).toBe(false);
  });
});

describe('unscannedPagesText', () => {
  it('names the number of pages, and says nothing without one', () => {
    expect(unscannedPagesText(1)).toBe('1 page could not be scanned.');
    expect(unscannedPagesText(3)).toBe('3 pages could not be scanned.');
    expect(unscannedPagesText(0)).toBeNull();
    expect(unscannedPagesText(undefined)).toBeNull();
  });
});
