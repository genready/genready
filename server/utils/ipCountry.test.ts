import { describe, expect, it } from 'vitest';
import { countryOf } from './ipCountry';

describe('countryOf', () => {
  it('knows the country of a shortened address', () => {
    // Public DNS of Google, and a block of the university of Sofia.
    expect(countryOf('8.8.8.0')).toBe('US');
    expect(countryOf('62.44.96.0')).toBe('BG');
    expect(countryOf('2001:4860:4860::')).toBe('US');
  });

  it.each([null, '', 'x', '127.0.0.0', '192.168.1.0'])('gives null for %s', (ip) => {
    expect(countryOf(ip)).toBeNull();
  });
});
