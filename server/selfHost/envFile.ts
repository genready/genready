/**
 * The file .env of a clone, for `npm run dev` and `npm run doctor`. It counts
 * only when it says itself that it belongs to a self-hosted copy. Another .env
 * can have the database of a running cloud server, and a second server there
 * would do every job twice.
 */
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { codeOf } from './startErrors';

interface EnvFile {
  text: string;
  values: NodeJS.Dict<string>;
}

const notUsed = (why: string) => `The file .env is not used, because ${why}.`;

/** Null when GenReady does not use the file. `say` gets the reason. */
export function readEnvFile(file: string, say: (line: string) => void = () => {}): EnvFile | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    const code = codeOf(err);
    if (code !== 'ENOENT') say(notUsed(`GenReady cannot read it (${code})`));
    return null;
  }
  const values = parseEnv(text) as NodeJS.Dict<string>;
  if (values.SELF_HOSTED === '1') return { text, values };
  say(notUsed('it does not have SELF_HOSTED=1'));
  return null;
}

/** Adds the values of the file to `env`. A value that is there already wins, also an empty one. */
export function loadEnvFile(
  env: NodeJS.ProcessEnv,
  file: string,
  say: (line: string) => void,
): void {
  const values = readEnvFile(file, say)?.values ?? {};
  for (const [name, value] of Object.entries(values)) {
    if (!(name in env)) env[name] = value;
  }
}
