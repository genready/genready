/**
 * The first import of every entry of the server (server/index.ts). Other
 * modules read the secrets and the address when they load, so both must be in
 * the environment before. Only a self-hosted copy needs this: in the cloud it
 * changes nothing, and only says when SELF_HOSTED has a wrong value.
 */
import { DEFAULT_SELF_HOST_ADDRESS } from '@shared/selfHost';
import { checkAddress } from '../utils/ownAddress';
import { checkTrustProxy } from '../utils/trustProxy';
import { checkDatabaseUrl } from './databaseUrl';
import { isSelfHosted } from './mode';
import { inDocker, loadOrCreateSecrets, secretsFolder } from './secrets';

/** One key alone is a mistake that nobody sees: the forms work, without a CAPTCHA. */
function warnAboutTurnstile(): void {
  const names = ['VITE_TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'];
  const missing = names.filter((name) => !process.env[name]?.trim());
  if (missing.length !== 1) return;
  console.warn(
    `The CAPTCHA (Turnstile) is off, because ${missing[0]} is not set. It needs both ${names.join(' and ')}.`,
  );
}

/** Only `1` turns the mode on, so a copy with `true` runs as the cloud. */
function warnAboutMode(): void {
  if (['', '0'].includes(process.env.SELF_HOSTED?.trim() ?? '')) return;
  console.warn(
    'SELF_HOSTED has a value that is not 1, so the self-hosted mode is off. Set SELF_HOSTED=1 to turn it on.',
  );
}

/** In Docker the port inside is not the port that people open, so there it says nothing. */
function warnAboutPort(): void {
  const port = process.env.PORT || '5000';
  if (inDocker() || port === new URL(DEFAULT_SELF_HOST_ADDRESS).port) return;
  console.warn(
    `APP_BASE_URL is not set, so links lead to ${DEFAULT_SELF_HOST_ADDRESS}, but GenReady listens on port ${port}. Set APP_BASE_URL to the address where you open GenReady.`,
  );
}

/** Throws a StartError, whose message tells the user what to do. */
export function prepareSelfHost(): void {
  if (!isSelfHosted()) return warnAboutMode();
  const ownAddressSet = Boolean(process.env.APP_BASE_URL?.trim());
  process.env.APP_BASE_URL = checkAddress(process.env.APP_BASE_URL);
  checkTrustProxy(process.env.TRUST_PROXY);
  checkDatabaseUrl();
  loadOrCreateSecrets(secretsFolder());
  console.log(
    `This is a self-hosted copy of GenReady. Its address is ${process.env.APP_BASE_URL} (APP_BASE_URL).`,
  );
  if (!ownAddressSet) warnAboutPort();
  warnAboutTurnstile();
}

try {
  prepareSelfHost();
} catch (err) {
  // The message tells the user what to do. A stack trace would hide it.
  console.error(`GenReady cannot start. ${(err as Error).message}`);
  process.exit(1);
}
