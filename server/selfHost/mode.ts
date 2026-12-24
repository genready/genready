/** True in a self-hosted copy. Only the value `1` turns it on. */
export function isSelfHosted(): boolean {
  return process.env.SELF_HOSTED?.trim() === '1';
}

/** True when a visitor can create an account. The cloud is always open. */
export function isSignupOpen(): boolean {
  return !isSelfHosted() || process.env.SIGNUP_OPEN?.trim() === '1';
}

/** One line in the start log of a self-hosted copy. The log of the cloud stays as it is. */
export function announceMode(log: (line: string) => void): void {
  if (isSelfHosted()) log('Mode: self-hosted (SELF_HOSTED=1)');
}
