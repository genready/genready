import { describe, it, expect } from 'vitest';
import { pickUtm, UTM_MAX_LENGTH } from './utm';

describe('pickUtm', () => {
  it('keeps the known tags from search params, trimmed', () => {
    expect(pickUtm(new URLSearchParams('utm_source=%20reddit%20&utm_term=geo&gclid=1'))).toEqual({
      utm_source: 'reddit',
      utm_term: 'geo',
    });
  });

  it('drops values that are too long instead of cutting them', () => {
    const long = 'x'.repeat(UTM_MAX_LENGTH + 1);
    expect(pickUtm({ utm_source: long, utm_medium: 'email' })).toEqual({ utm_medium: 'email' });
  });

  it('drops non-string values and accepts garbage input', () => {
    expect(pickUtm({ utm_source: ['a', 'b'], utm_medium: 5, utm_campaign: '  ' })).toEqual({});
    expect(pickUtm(null)).toEqual({});
    expect(pickUtm('utm_source=x')).toEqual({});
  });
});
