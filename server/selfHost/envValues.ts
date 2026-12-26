/** Mistakes in the values of .env that the setup check can see. No text repeats a value. */

/** The start of another setting inside a value, such as `abcGENREADY_PORT=3031`. */
const SECOND_NAME = /[A-Z][A-Z0-9]*_[A-Z0-9_]*=[^=\s]/;

export function hasSecondName(value: string): boolean {
  return SECOND_NAME.test(value);
}

export function secondNameText(name: string): string {
  return `${name} has a second NAME=value inside. In .env, put each one on its own line.`;
}

/** What is wrong with a key or an ID, or null. A header cannot carry most of these characters. */
export function keyProblem(name: string, value: string): string | null {
  if (hasSecondName(value)) return secondNameText(name);
  if (/[^\x21-\x7e]|['"`]/.test(value.trim())) {
    return `${name} has a space, a quote or another character that no key has. Copy the key again.`;
  }
  return null;
}
