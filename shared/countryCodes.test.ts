import { describe, expect, it } from 'vitest';
import { alpha3ToAlpha2 } from './countryCodes';

describe('alpha3ToAlpha2', () => {
  it('maps Search Console alpha-3 codes', () => {
    expect(['usa', 'DEU', 'gbr', 'bgr'].map(alpha3ToAlpha2)).toEqual(['US', 'DE', 'GB', 'BG']);
    expect(alpha3ToAlpha2('zzz')).toBeNull();
  });

  it('is null for input that is not a 3-letter code', () => {
    expect(alpha3ToAlpha2('')).toBeNull();
    expect(alpha3ToAlpha2('US')).toBeNull();
    expect(alpha3ToAlpha2('usaa')).toBeNull();
    expect(alpha3ToAlpha2('__proto__')).toBeNull();
    expect(alpha3ToAlpha2('constructor')).toBeNull();
    expect(alpha3ToAlpha2(undefined as unknown as string)).toBeNull();
  });

  it('has a full table of 250 unique, well-formed codes', () => {
    // Probe all 17576 triples. 249 ISO 3166-1 codes plus XKK (Kosovo, used by Search Console).
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const found: string[] = [];
    for (const a of letters)
      for (const b of letters)
        for (const c of letters) {
          const v = alpha3ToAlpha2(`${a}${b}${c}`);
          if (v !== null) {
            expect(v).toMatch(/^[A-Z]{2}$/);
            found.push(v);
          }
        }
    expect(found.length).toBe(250);
    expect(new Set(found).size).toBe(250);
  });

  it('maps a spread of codes, including non-obvious ones', () => {
    const pairs: Record<string, string> = {
      CHE: 'CH',
      DEU: 'DE',
      NLD: 'NL',
      SWE: 'SE',
      PRT: 'PT',
      ROU: 'RO',
      GRC: 'GR',
      ARE: 'AE',
      ZAF: 'ZA',
      KOR: 'KR',
      JPN: 'JP',
      CHN: 'CN',
      IND: 'IN',
      BRA: 'BR',
      MEX: 'MX',
      CAN: 'CA',
      AUS: 'AU',
      NZL: 'NZ',
      SGP: 'SG',
      HKG: 'HK',
      TWN: 'TW',
      ALA: 'AX',
      SSD: 'SS',
      XKK: 'XK',
    };
    for (const [a3, a2] of Object.entries(pairs)) {
      expect(alpha3ToAlpha2(a3)).toBe(a2);
    }
  });
});
