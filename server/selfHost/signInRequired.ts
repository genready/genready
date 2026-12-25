import type { Request } from 'express';
import { isSelfHosted } from './mode';

export const SIGN_IN_REQUIRED = {
  code: 'SIGN_IN_REQUIRED',
  message: 'Sign in to scan a page.',
} as const;

/**
 * True for a visitor without an account in a self-hosted copy. A route that
 * starts a scan or a request to another server then answers 401 with
 * SIGN_IN_REQUIRED. Use it after optionalAuthenticateToken. The cloud serves
 * such visitors.
 */
export function needsSignIn(req: Request): boolean {
  return isSelfHosted() && !req.user;
}
