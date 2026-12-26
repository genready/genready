import { describe, expect, it } from 'vitest';
import { listenLimits, listenState, xEnabled } from './config';

describe('listen config', () => {
  it('is not configured without the Bright Data key', () => {
    expect(listenState({})).toBe('not_configured');
    expect(listenState({ BRIGHTDATA_API_KEY: '  ', LISTEN_ENABLED: '1' })).toBe('not_configured');
  });

  it('is not configured without the SERP zone: Reddit threads are found with Google', () => {
    const env = {
      BRIGHTDATA_API_KEY: 'k',
      LISTEN_ENABLED: '1',
      CLORO_API_KEY: 'c',
      AI_TRACKING_ENABLED: '1',
    };
    expect(listenState(env)).toBe('not_configured');
    expect(listenState({ ...env, BRIGHTDATA_SERP_ZONE: '  ' })).toBe('not_configured');
    expect(listenState({ ...env, BRIGHTDATA_SERP_ZONE: 'zone1' })).toBe('enabled');
  });

  it('is disabled unless LISTEN_ENABLED is 1 and AI tracking is enabled', () => {
    const base = { BRIGHTDATA_API_KEY: 'k', BRIGHTDATA_SERP_ZONE: 'zone1' };
    expect(listenState(base)).toBe('disabled');
    expect(listenState({ ...base, LISTEN_ENABLED: '1' })).toBe('disabled');
    expect(listenState({ ...base, LISTEN_ENABLED: '1', CLORO_API_KEY: 'c' })).toBe('disabled');
    expect(
      listenState({
        ...base,
        LISTEN_ENABLED: 'true',
        CLORO_API_KEY: 'c',
        AI_TRACKING_ENABLED: '1',
      }),
    ).toBe('disabled');
    expect(
      listenState({
        ...base,
        LISTEN_ENABLED: '1',
        CLORO_API_KEY: 'c',
        AI_TRACKING_ENABLED: '1',
      }),
    ).toBe('enabled');
  });

  // Without it Listen picks no posts, but Bright Data still sends its bill.
  it.each([
    ['1', undefined, 'not_configured'],
    ['1', '  ', 'not_configured'],
    ['1', 'k', 'enabled'],
    // The cloud does not change.
    ['0', undefined, 'enabled'],
    [undefined, undefined, 'enabled'],
  ])('with SELF_HOSTED=%s and OPENROUTER_API_KEY=%j is %s', (mode, key, state) => {
    const env = {
      SELF_HOSTED: mode,
      OPENROUTER_API_KEY: key,
      BRIGHTDATA_API_KEY: 'k',
      BRIGHTDATA_SERP_ZONE: 'zone1',
      LISTEN_ENABLED: '1',
      CLORO_API_KEY: 'c',
      AI_TRACKING_ENABLED: '1',
    };
    expect(listenState(env)).toBe(state);
  });

  it('turns X on only with the flag and the SERP zone', () => {
    expect(xEnabled({})).toBe(false);
    expect(xEnabled({ LISTEN_X_ENABLED: '1' })).toBe(false);
    expect(xEnabled({ LISTEN_X_ENABLED: '1', BRIGHTDATA_SERP_ZONE: ' ' })).toBe(false);
    expect(xEnabled({ BRIGHTDATA_SERP_ZONE: 'z' })).toBe(false);
    expect(xEnabled({ LISTEN_X_ENABLED: '1', BRIGHTDATA_SERP_ZONE: 'z' })).toBe(true);
  });

  it('gives the default limits and clamps the billing day', () => {
    expect(listenLimits({})).toEqual({
      capUsd: 50,
      usdPer1kRecords: 1.5,
      usdPer1kSerp: 1.5,
      billingDay: 1,
    });
    expect(listenLimits({ BRIGHTDATA_BILLING_DAY: '31' }).billingDay).toBe(28);
    expect(listenLimits({ BRIGHTDATA_BILLING_DAY: '0' }).billingDay).toBe(1);
    expect(listenLimits({ BRIGHTDATA_MONTHLY_CAP_USD: 'abc' }).capUsd).toBe(50);
    expect(
      listenLimits({
        BRIGHTDATA_MONTHLY_CAP_USD: '20',
        BRIGHTDATA_USD_PER_1K_RECORDS: '2',
        BRIGHTDATA_USD_PER_1K_SERP: '3',
      }),
    ).toMatchObject({ capUsd: 20, usdPer1kRecords: 2, usdPer1kSerp: 3 });
  });
});
