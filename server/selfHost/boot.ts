/**
 * The first import of every entry of the server (server/index.ts). Other
 * modules read the secrets and the address when they load, so both must be in
 * the environment before. Only a self-hosted copy needs this: in the cloud it
 * changes nothing, and only says when SELF_HOSTED has a wrong value.
 */
import { existsSync } from 'node:fs';
import { pickDriver } from '../dbDriver';
import { DEFAULT_SELF_HOST_ADDRESS } from '@shared/selfHost';
import { checkAddress } from '../utils/ownAddress';
import { checkTrustProxy } from '../utils/trustProxy';
import { isSelfHosted } from './mode';
import { loadOrCreateSecrets } from './secrets';
import { StartError } from './startErrors';

/** The volume of the Docker image. Without it, a folder that git ignores. */
const DOCKER_FOLDER = '/app/secrets';
const LOCAL_FOLDER = 'data/secrets';

/** server/db.ts checks it too, but there a mistake ends in a stack trace. */
function checkDatabaseUrl(): void {
  const url = process.env.DATABASE_URL;
  if (!url?.trim()) {
    throw new StartError(
      'DATABASE_URL is not set. Set it to the address of your Postgres database, for example postgresql://user:password@host:5432/database, then start GenReady again.',
    );
  }
  try {
    pickDriver(url, process.env.DATABASE_DRIVER);
  } catch (err) {
    // Its sentences are for the user, and none shows the address.
    throw new StartError((err as Error).message);
  }
}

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
  if (existsSync(DOCKER_FOLDER) || port === new URL(DEFAULT_SELF_HOST_ADDRESS).port) return;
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
  loadOrCreateSecrets(
    process.env.SECRETS_DIR?.trim() || (existsSync(DOCKER_FOLDER) ? DOCKER_FOLDER : LOCAL_FOLDER),
  );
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
