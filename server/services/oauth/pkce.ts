/**
 * PKCE, the thing that stops a stolen authorization code being usable.
 *
 * OAuth 2.1 makes this mandatory, and we only accept S256. `plain` is still in
 * the RFC and is worth nothing here: it puts the verifier in the authorization
 * request, which is exactly where an attacker who can read the code can read
 * it too.
 *
 * Kept pure and separate because a subtle mistake in this file is a
 * vulnerability rather than a bug, and it should be readable on its own.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

/** The only method we accept. Advertised in the authorization server metadata. */
export const SUPPORTED_CODE_CHALLENGE_METHODS = ['S256'] as const;

/** RFC 7636 section 4.1: 43 to 128 characters from the unreserved set. */
const VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

/** A challenge is base64url of a SHA-256 digest: 43 characters, no padding. */
const CHALLENGE_PATTERN = /^[A-Za-z0-9\-_]{43}$/;

export function isValidCodeVerifier(verifier: unknown): verifier is string {
  return typeof verifier === 'string' && VERIFIER_PATTERN.test(verifier);
}

export function isValidCodeChallenge(challenge: unknown): challenge is string {
  return typeof challenge === 'string' && CHALLENGE_PATTERN.test(challenge);
}

/** base64url(SHA256(verifier)), as RFC 7636 defines S256. */
export function deriveChallenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/**
 * Does this verifier match the challenge recorded when the code was issued?
 *
 * Compared in constant time. The challenge is not secret, but the comparison
 * is cheap to do properly and the habit is what matters in this file.
 */
export function verifyCodeChallenge(verifier: unknown, challenge: unknown): boolean {
  if (!isValidCodeVerifier(verifier) || !isValidCodeChallenge(challenge)) return false;

  const derived = Buffer.from(deriveChallenge(verifier));
  const expected = Buffer.from(challenge);
  if (derived.length !== expected.length) return false;

  return timingSafeEqual(derived, expected);
}
