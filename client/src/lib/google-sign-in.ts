import { GOOGLE_SESSION_COOKIE, googleAuthPath } from '@shared/post-login';
import { getSessionId } from './session';

/**
 * Leave for the Google sign-in. The session id of this browser goes along in a
 * short-lived cookie, so the scans from before the sign-in join the account.
 * Not in the address: whoever has the id sees those scans.
 */
export function startGoogleSignIn(options: Parameters<typeof googleAuthPath>[0]): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${GOOGLE_SESSION_COOKIE}=${getSessionId()}; Path=/auth/google; Max-Age=600; SameSite=Lax${secure}`;
  window.location.href = googleAuthPath(options);
}
