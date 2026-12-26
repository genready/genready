/**
 * The secrets of a self-hosted copy. The first start makes them and keeps them
 * in one file, because signed-in users and stored tokens need the same values
 * after a restart and after an upgrade.
 */
import { randomBytes } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { codeOf, StartError } from './startErrors';

/** The volume of the Docker image. Without it, a folder that git ignores. */
const DOCKER_FOLDER = '/app/secrets';
const LOCAL_FOLDER = 'data/secrets';

/** True in the Docker image of GenReady. */
export function inDocker(): boolean {
  return existsSync(DOCKER_FOLDER);
}

export function secretsFolder(): string {
  return process.env.SECRETS_DIR?.trim() || (inDocker() ? DOCKER_FOLDER : LOCAL_FOLDER);
}

/** The readers of these want exactly 32 bytes as hex (server/lib/crypto.ts). */
const HEX_KEYS = [
  'WEBHOOK_ENCRYPTION_KEY',
  'SEARCH_CONSOLE_TOKEN_KEY',
  'CLOUDFLARE_TOKEN_KEY',
] as const;

export const SECRET_NAMES = ['JWT_SECRET', 'SESSION_SECRET', 'CSRF_SECRET', ...HEX_KEYS] as const;

type Secrets = Record<(typeof SECRET_NAMES)[number], string>;

const HEX_32_BYTES = /^[0-9a-f]{64}$/i;
const JWT_MIN_LENGTH = 32;

const missingNames = () => SECRET_NAMES.filter((name) => !process.env[name]?.trim());

/** A wrong value would stop the server with a stack trace, or fail much later. */
function checkEnvironment(): void {
  const jwt = process.env.JWT_SECRET?.trim();
  if (jwt && jwt.length < JWT_MIN_LENGTH) {
    throw new StartError(
      `JWT_SECRET must have at least ${JWT_MIN_LENGTH} characters. Make it longer, or leave it empty if this copy never had one: GenReady then makes its own.`,
    );
  }
  for (const name of HEX_KEYS) {
    const value = process.env[name];
    if (value?.trim() && !HEX_32_BYTES.test(value)) {
      throw new StartError(
        `${name} must have exactly 64 characters, only 0 to 9 and a to f. Correct it, or leave it empty if this copy never had one: GenReady then makes its own.`,
      );
    }
  }
}

/** Every file has all 6 values that this module made, 64 hex characters each. */
function isComplete(value: unknown): value is Secrets {
  const secrets = value as Partial<Secrets> | null;
  return SECRET_NAMES.every((name) => HEX_32_BYTES.test(String(secrets?.[name])));
}

function readSecrets(file: string): Secrets {
  let secrets: unknown;
  const text = readFileSync(file, 'utf8');
  try {
    secrets = JSON.parse(text);
  } catch {
    // The error of JSON.parse holds a part of the text, so nobody may see it.
  }
  if (isComplete(secrets)) return secrets;
  throw new StartError(
    `The file ${file} with the secrets of this copy is damaged. GenReady does not write over it, because the stored tokens need the old values. Restore the file from a backup. If you have no backup, delete the file and start GenReady again: then everyone must sign in again, and you must connect webhooks and other services again.`,
  );
}

/** A folder on exFAT or on a network share can refuse every hard link. */
function giveName(temporary: string, file: string): void {
  try {
    linkSync(temporary, file);
  } catch (err) {
    const code = codeOf(err);
    if (!/^(EPERM|ENOTSUP|ENOSYS)$/.test(code)) throw err;
    throw new StartError(
      `GenReady cannot keep its secrets in the folder ${path.dirname(file)}, because the folder does not support hard links (${code}). A folder on an exFAT disk or on a network share often does not. Use a Docker volume or a folder on another disk, or set SECRETS_DIR to one, then start GenReady again.`,
    );
  }
}

/** Only a warning: Docker on some systems gives every file of a mounted folder the same rights. */
function warnAboutRights(file: string): void {
  const stats = statSync(file, { throwIfNoEntry: false });
  // Windows has no such owner and rights.
  const user = process.getuid?.();
  if (!stats || user === undefined) return;
  if (stats.uid !== user) {
    console.warn(
      `The file ${file} with the secrets of this copy belongs to another user. That user can read and change it. Give it to the user that runs GenReady, with the rights 600.`,
    );
  } else if (stats.mode & 0o044) {
    console.warn(
      `Other users of this computer can read ${file} with the secrets of this copy. To stop that, run chmod 600 on this file.`,
    );
  }
}

/**
 * Writes a complete file, then gives it its name in one step, so a crash leaves
 * no half file. A hard link and not a rename: a rename would replace the file
 * of another start at the same moment, and that one already uses its values.
 */
function createSecrets(file: string): void {
  const secrets = Object.fromEntries(
    SECRET_NAMES.map((name) => [name, randomBytes(32).toString('hex')]),
  );
  // The process id is not enough: it is 1 in every container.
  const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(temporary, `${JSON.stringify(secrets, null, 2)}\n`, {
      mode: 0o600,
      flag: 'wx',
      flush: true,
    });
    giveName(temporary, file);
    console.log(`Made the secrets of this copy in ${file}. Keep this file in your backup.`);
  } catch (err) {
    // Another start was faster. Its values count.
    if (codeOf(err) !== 'EEXIST') throw err;
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * Puts the secrets that the environment does not have into the environment,
 * from `secrets.json` in `dir`. Makes the file when it does not exist. A value
 * in the environment wins, and it is never written to the file: the file then
 * has a value that nothing uses.
 */
export function loadOrCreateSecrets(dir: string): void {
  checkEnvironment();
  const missing = missingNames();
  if (missing.length === 0) return;

  const file = path.resolve(dir, 'secrets.json');
  let secrets: Secrets;
  try {
    secrets = readSecrets(file);
  } catch (err) {
    if (codeOf(err) !== 'ENOENT') throw readProblem(file, err);
    try {
      createSecrets(file);
    } catch (writeErr) {
      if (writeErr instanceof StartError) throw writeErr;
      throw writeProblem(file, writeErr);
    }
    try {
      secrets = readSecrets(file);
    } catch (readErr) {
      throw readProblem(file, readErr);
    }
  }
  warnAboutRights(file);
  for (const name of missing) process.env[name] = secrets[name];
}

/** For the setup check: false when the next start makes the file. Changes nothing. */
export function hasSecrets(dir: string): boolean {
  checkEnvironment();
  if (missingNames().length === 0) return true;
  const file = path.resolve(dir, 'secrets.json');
  try {
    readSecrets(file);
    return true;
  } catch (err) {
    if (codeOf(err) !== 'ENOENT') throw readProblem(file, err);
  }
  // The start also makes the folder, so the first one above it that exists counts.
  let folder = path.dirname(file);
  while (!existsSync(folder)) folder = path.dirname(folder);
  try {
    accessSync(folder, constants.W_OK);
  } catch (err) {
    throw writeProblem(file, err);
  }
  return false;
}

function writeProblem(file: string, err: unknown): Error {
  return new StartError(
    `GenReady cannot keep its secrets in the folder ${path.dirname(file)}, because it cannot write there (${codeOf(err)}). With Docker, the volume for this folder must belong to the user that runs GenReady. Correct the rights, or set SECRETS_DIR to another folder that stays after a restart, then start GenReady again.`,
  );
}

function readProblem(file: string, err: unknown): Error {
  if (err instanceof StartError) return err;
  return new StartError(
    `GenReady cannot read the file ${file} with the secrets of this copy (${codeOf(err)}). It must belong to the user that runs GenReady. Correct the rights, or restore the file from a backup, then start GenReady again.`,
  );
}
