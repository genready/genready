import express from 'express';
import { describe, expect, it } from 'vitest';
import { trustProxySetting } from './trustProxy';

/** True when Express reads X-Forwarded-For from a proxy with this address. */
const trusts = (value: string | undefined, proxy: string, production = true) => {
  const app = express();
  app.set('trust proxy', trustProxySetting(value, production));
  return (app.get('trust proxy fn') as (address: string, hop: number) => boolean)(proxy, 0);
};

describe('trustProxySetting', () => {
  it('reads digits as the number of proxies', () => {
    expect(trustProxySetting('1', true)).toBe(1);
    expect(trustProxySetting('2', true)).toBe(2);
    expect(trusts('1', '172.18.0.1')).toBe(true);
    expect(trusts('0', '172.18.0.1')).toBe(false);
  });

  // The cloud uses a value like these.
  it.each(['loopback', 'uniquelocal', '10.0.0.7', 'loopback, 10.0.0.0/8', ' 1', '1.0'])(
    'does not change %j',
    (value) => {
      expect(trustProxySetting(value, true)).toBe(value);
    },
  );

  it.each([undefined, ''])('has the same default as before for %j', (value) => {
    expect(trustProxySetting(value, true)).toBe('loopback');
    expect(trustProxySetting(value, false)).toBe(1);
  });
});
