import { describe, it, expect } from 'vitest';
import { apiRateLimitPerMinute } from '../utils/apiRateTiers';

describe('apiRateLimitPerMinute', () => {
  it('gives free plans 60/min', () => {
    expect(apiRateLimitPerMinute('free')).toBe(60);
  });
  it('gives pro 120/min', () => {
    expect(apiRateLimitPerMinute('pro')).toBe(120);
  });
  it('gives agency 300/min', () => {
    expect(apiRateLimitPerMinute('agency')).toBe(300);
  });
  it('gives unlimited plans 600/min', () => {
    expect(apiRateLimitPerMinute('internal')).toBe(600);
  });
  it('falls back to 60/min for unknown plans', () => {
    expect(apiRateLimitPerMinute('nonsense')).toBe(60);
  });
});
