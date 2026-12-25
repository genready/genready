/**
 * The first import of every entry of the server (server/index.ts). Other
 * modules read the secrets and the address when they load, so both must be in
 * the environment before. Only a self-hosted copy needs this: in the cloud it
 * changes nothing.
 */
import { existsSync } from 'node:fs';
import { checkAddress } from '../utils/ownAddress';
import { isSelfHosted } from './mode';
import { loadOrCreateSecrets } from './secrets';

/** The volume of the Docker image. Without it, a folder that git ignores. */
const DOCKER_FOLDER = '/app/secrets';
const LOCAL_FOLDER = 'data/secrets';

/** Throws a StartError, whose message tells the user what to do. */
export function prepareSelfHost(): void {
  if (!isSelfHosted()) return;
  process.env.APP_BASE_URL = checkAddress(process.env.APP_BASE_URL);
  loadOrCreateSecrets(
    process.env.SECRETS_DIR?.trim() || (existsSync(DOCKER_FOLDER) ? DOCKER_FOLDER : LOCAL_FOLDER),
  );
  console.log(
    `This is a self-hosted copy of GenReady. Its address is ${process.env.APP_BASE_URL} (APP_BASE_URL).`,
  );
}

try {
  prepareSelfHost();
} catch (err) {
  // The message tells the user what to do. A stack trace would hide it.
  console.error(`GenReady cannot start. ${(err as Error).message}`);
  process.exit(1);
}
