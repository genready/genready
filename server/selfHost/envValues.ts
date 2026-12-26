/** Mistakes in the lines of .env that the setup check can see. No text repeats a value. */
import { SETTING_NAMES } from './settingNames';

const KNOWN = new Set(SETTING_NAMES);
/** Without PORT and HOST: these are also the end of many other names. */
const LONG_NAMES = SETTING_NAMES.filter((name) => name.includes('_')).join('|');
/** Such as `abcGENREADY_PORT=3031`, after a lost line break. */
const INSIDE_VALUE = new RegExp(`(?:${LONG_NAMES})(?==)`);
/** The same where the name should be. `E2E_DATABASE_URL` is a name of its own. */
const END_OF_NAME = new RegExp(`[^_](${LONG_NAMES})$`);

/** What is wrong with one NAME=value, or null. It names only settings that GenReady knows. */
export function lineProblem(name: string, value: string): string | null {
  const known = KNOWN.has(name);
  const second = (known ? undefined : END_OF_NAME.exec(name)?.[1]) ?? INSIDE_VALUE.exec(value)?.[0];
  if (!second) return null;
  return known
    ? `${name} also has ${second} in its value. In .env, put each one on its own line.`
    : `Another text stands before ${second}. In .env, put ${second} on its own line.`;
}

export const isKnownSetting = (name: string) => KNOWN.has(name);

/** What is wrong with a key or an ID, or null. A header cannot carry most of these characters. */
export function keyProblem(name: string, value: string): string | null {
  const problem = lineProblem(name, value);
  if (problem) return problem;
  if (/[^\x21-\x7e]|['"`]/.test(value.trim())) {
    return `${name} has a space, a quote or another character that no key has. Copy the key again.`;
  }
  return null;
}
