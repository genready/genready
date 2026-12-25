import express from 'express';
import { StartError } from '../selfHost/startErrors';

/**
 * The value for Express `trust proxy`. Digits become a number, the number of
 * proxies in front of the app: Express reads the text "1" as the address
 * 0.0.0.1, so it would trust nobody. Every other value is an address, a range
 * or a name such as `loopback`, and goes to Express as it is.
 */
export function trustProxySetting(value: string | undefined, production: boolean): string | number {
  if (!value) return production ? 'loopback' : 1;
  return /^\d+$/.test(value) ? Number(value) : value;
}

/** Express throws for a value it cannot read. A self-hosted copy says what to do instead. */
export function checkTrustProxy(value: string | undefined): void {
  try {
    express().set('trust proxy', trustProxySetting(value, true));
  } catch {
    throw new StartError(
      'TRUST_PROXY has a value that is not allowed. Use the number of proxies in front of GenReady (1 for one proxy) or the IP address of the proxy. Leave it empty without a proxy.',
    );
  }
}
