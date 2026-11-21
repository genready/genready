import { describe, it, expect } from 'vitest';
import { campaignFromSearch, pickUtm, UTM_MAX_LENGTH } from './utm';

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

// Launch sites add ?ref=<site> to the link and accept no utm tags in the URL
// field (Product Hunt is one). A ref value counts as the source.
describe('campaignFromSearch', () => {
  it('uses ref as the source when the address has no utm_source', () => {
    expect(campaignFromSearch(new URLSearchParams('ref=producthunt'))).toEqual({
      utm_source: 'producthunt',
      utm_medium: 'referral',
    });
  });

  it('keeps utm_source when both are present', () => {
    expect(campaignFromSearch(new URLSearchParams('utm_source=reddit&ref=producthunt'))).toEqual({
      utm_source: 'reddit',
    });
  });

  it('keeps a utm_medium that the link already has', () => {
    expect(campaignFromSearch(new URLSearchParams('ref=Uneed&utm_medium=launch'))).toEqual({
      utm_source: 'uneed',
      utm_medium: 'launch',
    });
  });

  it('accepts a known site written as a domain', () => {
    expect(campaignFromSearch(new URLSearchParams('ref=uneed.best'))).toEqual({
      utm_source: 'uneed',
      utm_medium: 'referral',
    });
  });

  it('ignores ref values of sites not on the list, such as usernames', () => {
    expect(campaignFromSearch(new URLSearchParams('ref=john.smith'))).toEqual({});
    expect(campaignFromSearch(new URLSearchParams('ref=ab12cd34'))).toEqual({});
    expect(campaignFromSearch(new URLSearchParams('ref=main'))).toEqual({});
  });

  it('ignores a ref value that is not a plain site name', () => {
    expect(campaignFromSearch(new URLSearchParams('ref=<script>'))).toEqual({});
    expect(campaignFromSearch(new URLSearchParams(`ref=${'a'.repeat(51)}`))).toEqual({});
    expect(campaignFromSearch(new URLSearchParams('ref='))).toEqual({});
  });
});
