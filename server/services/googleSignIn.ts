import type { Profile } from 'passport-google-oauth20';
import type { User } from '@shared/schemas/auth';
import { storage } from '../storage';
import {
  claimWithGoogle,
  findUnclaimedByEmail,
  findUserByEmailAnyCase,
} from '../repositories/userClaims';
import { isUnclaimed } from './wpOnboarding/unclaimed';
import { marketingConsentColumns } from '@shared/marketingConsent';
import { isSelfHosted } from '../selfHost/mode';
import { SignupClosedError } from '../selfHost/signup';

export type GoogleProfileInput = Pick<Profile, 'id' | 'displayName' | 'emails' | 'photos'> & {
  _json?: { email_verified?: boolean };
};

export type GoogleSignIn =
  | { kind: 'user'; user: User; isNew: boolean }
  | { kind: 'set_password' }
  | { kind: 'unverified_email' }
  | { kind: 'signup_closed' }
  | { kind: 'use_password' };

/**
 * Which user a Google profile signs in as. A Google ID links to an existing
 * account found by email only when Google says the email is verified (spec
 * R12, Kris 2026-10-16), else anyone who controls a Google account with that
 * address could take the account over. An account already linked by Google
 * ID and a new user are unchanged. profile._json is the userinfo answer that
 * passport-google-oauth20 2.0.0 stores (lib/strategy.js:120).
 */
export async function resolveGoogleSignIn(profile: GoogleProfileInput): Promise<GoogleSignIn> {
  const googleId = profile.id;
  const email = profile.emails?.[0]?.value;
  const avatar = profile.photos?.[0]?.value ?? null;
  if (!email) throw new Error('No email found in Google profile');

  const linked = await storage.getUserByGoogleId(googleId);
  if (linked) return { kind: 'user', user: linked, isNew: false };

  const selfHosted = isSelfHosted();
  const byEmail =
    (await storage.getUserByEmail(email)) ??
    (await (selfHosted ? findUserByEmailAnyCase(email) : findUnclaimedByEmail(email)));
  if (byEmail) {
    const verified = profile._json?.email_verified === true;
    // The admin of a self-hosted copy typed an email that nobody checked. Its
    // real owner must not get the server.
    if (selfHosted && verified && byEmail.role !== 'user') return { kind: 'use_password' };
    if (isUnclaimed(byEmail)) {
      if (!verified) return { kind: 'set_password' };
      const claimed = await claimWithGoogle(byEmail.id, googleId, avatar);
      if (!claimed) throw new Error('The account changed during Google sign-in');
      return { kind: 'user', user: claimed, isNew: false };
    }
    if (!verified) return { kind: 'unverified_email' };
    // Password sign-up never verifies the email, so whoever made this
    // account may not own the address (pre-hijack, security audit run-1).
    // Google has now proved ownership: end every way in the maker could have
    // kept, and any marketing consent they recorded for that address. The
    // owner can set a new password with "Forgot password".
    const user = await storage.updateUser(byEmail.id, {
      googleId,
      password: null,
      ...marketingConsentColumns(false),
    });
    await storage.deleteSessionsByUserId(byEmail.id);
    await storage.invalidatePasswordResetTokensForUser(byEmail.id);
    await storage.revokeApiCredentialsForUser(byEmail.id);
    return { kind: 'user', user, isNew: false };
  }

  // Default role 'user'. Admin roles are assigned by hand.
  try {
    const user = await storage.createUser({
      googleId,
      email,
      name: profile.displayName,
      avatar: avatar ?? undefined,
      role: 'user',
    });
    return { kind: 'user', user, isNew: true };
  } catch (error) {
    if (error instanceof SignupClosedError) return { kind: 'signup_closed' };
    throw error;
  }
}
