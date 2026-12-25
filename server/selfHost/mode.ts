/** True in a self-hosted copy. Only the value `1` turns it on. */
export function isSelfHosted(): boolean {
  return process.env.SELF_HOSTED?.trim() === '1';
}

/** True when the owner of a self-hosted copy lets more people create an account. */
export function isSignupSwitchOn(): boolean {
  return process.env.SIGNUP_OPEN?.trim() === '1';
}

/**
 * True while nobody has an account on a self-hosted copy: the next person who
 * signs up becomes its admin. Throws when the database does not answer.
 */
export async function readFirstAccount(): Promise<boolean> {
  // Loaded when needed: plan.ts imports this file and must not load the database.
  const [{ db }, { hasAccount }] = await Promise.all([import('../db'), import('./signup')]);
  return !(await hasAccount(db));
}

/** The same for the page: false when the database does not answer. */
export async function isFirstAccount(): Promise<boolean> {
  try {
    return await readFirstAccount();
  } catch (err) {
    console.error('Could not check if sign-up is open:', (err as Error)?.name);
    return false;
  }
}

/**
 * True when a visitor can create an account: always in the cloud, and in a
 * self-hosted copy for the first account or with SIGNUP_OPEN=1. This is for
 * the page and for an early answer. The insert decides again, under a lock
 * (signup.ts). Throws when the database does not answer.
 */
export async function readSignupOpen(): Promise<boolean> {
  return !isSelfHosted() || isSignupSwitchOn() || readFirstAccount();
}

/** The same for the page: closed when the database does not answer. */
export async function isSignupOpen(): Promise<boolean> {
  try {
    return await readSignupOpen();
  } catch (err) {
    console.error('Could not check if sign-up is open:', (err as Error)?.name);
    return false;
  }
}

/** One line in the start log of a self-hosted copy. The log of the cloud stays as it is. */
export function announceMode(log: (line: string) => void): void {
  if (isSelfHosted()) log('Mode: self-hosted (SELF_HOSTED=1)');
}
