/** True in a self-hosted copy. Only the value `1` turns it on. */
export function isSelfHosted(): boolean {
  return process.env.SELF_HOSTED?.trim() === '1';
}
