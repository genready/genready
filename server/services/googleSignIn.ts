import type { Profile } from 'passport-google-oauth20';
import type { User } from '@shared/schemas/auth';
import { storage } from '../storage';
import { claimWithGoogle } from '../repositories/userClaims';
import { isUnclaimed } from './wpOnboarding/unclaimed';

export type GoogleProfileInput = Pick<Profile, 'id' | 'displayName' | 'emails' | 'photos'> & {
  _json?: { email_verified?: boolean };
};

export type GoogleSignIn = { kind: 'user'; user: User; isNew: boolean } | { kind: 'set_password' };

/**
 * Which user a Google profile signs in as. Unchanged for every account
 * except an unclaimed plugin account: Google claims it only when Google says
 * the email is verified (spec R12, Kris 2026-10-16). profile._json is the
 * userinfo answer that passport-google-oauth20 2.0.0 stores
 * (lib/strategy.js:120).
 */
export async function resolveGoogleSignIn(profile: GoogleProfileInput): Promise<GoogleSignIn> {
  const googleId = profile.id;
  const email = profile.emails?.[0]?.value;
  const avatar = profile.photos?.[0]?.value ?? null;
  if (!email) throw new Error('No email found in Google profile');

  const linked = await storage.getUserByGoogleId(googleId);
  if (linked) return { kind: 'user', user: linked, isNew: false };

  const byEmail = await storage.getUserByEmail(email);
  if (byEmail) {
    if (isUnclaimed(byEmail)) {
      if (profile._json?.email_verified !== true) return { kind: 'set_password' };
      const claimed = await claimWithGoogle(byEmail.id, googleId, avatar);
      if (!claimed) throw new Error('The account changed during Google sign-in');
      return { kind: 'user', user: claimed, isNew: false };
    }
    const user = await storage.updateUser(byEmail.id, { googleId });
    return { kind: 'user', user, isNew: false };
  }

  // Default role 'user'. Admin roles are assigned by hand.
  const user = await storage.createUser({
    googleId,
    email,
    name: profile.displayName,
    avatar: avatar ?? undefined,
    role: 'user',
  });
  return { kind: 'user', user, isNew: true };
}
