import { randomBytes } from 'node:crypto';
import { findUserByEmailAnyCase } from '../repositories/userClaims';
import { storage } from '../storage';
import { getAppBaseUrl } from '../utils/appBaseUrl';
import { StartError } from './startErrors';

const LINK_TTL_MS = 60 * 60 * 1000;

/**
 * A link that sets a new password, for a copy without email. It uses the reset
 * tokens and the page of "Forgot password", so it works once, and the new
 * password ends the sessions and the API keys of the account. Unlike that
 * page, it also works for an account that has only Google sign-in: whoever
 * runs this command already controls the server.
 */
export async function resetPassword(email: string): Promise<string> {
  const address = email.trim();
  const user = (await storage.getUserByEmail(address)) ?? (await findUserByEmailAnyCase(address));
  if (!user) throw new StartError(`No account has the email ${address}.`);

  const token = randomBytes(32).toString('hex');
  await storage.invalidatePasswordResetTokensForUser(user.id);
  await storage.createPasswordResetToken({
    userId: user.id,
    token,
    expiresAt: new Date(Date.now() + LINK_TTL_MS),
  });
  return `${getAppBaseUrl()}/reset-password?token=${token}`;
}
