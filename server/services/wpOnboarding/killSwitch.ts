import type { NextFunction, Request, Response } from 'express';
import { isSelfHosted } from '../../selfHost/mode';
import { SIGN_IN_REQUIRED } from '../../selfHost/signInRequired';
import { SIGNUP_CLOSED } from '../../selfHost/signup';
import { apiError } from '../../utils/apiResponse';

export const WP_ONBOARDING_OFF_MESSAGE =
  'Scans from the WordPress plugin without an account are off for now. Connect with a GenReady account.';

/**
 * The switch for the WordPress routes that need no account (spec R1). Only
 * the exact value '1' turns them on, so a merge changes nothing for users.
 * Read on every request: Kris changes .env and restarts with
 * `pm2 restart ecosystem.config.cjs --only genready --update-env`.
 */
export function wpOnboardingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WP_ANON_ONBOARDING === '1';
}

/**
 * Answers 503 before any other work when the switch is off. In a self-hosted
 * copy these routes are always closed: they make accounts and scans for people
 * without an account. The router is mounted on /wp, so the path starts after it.
 */
export function requireWpOnboarding(req: Request, res: Response, next: NextFunction): void {
  if (isSelfHosted()) {
    if (/^\/accounts\b/i.test(req.path)) {
      apiError(res, 403, SIGNUP_CLOSED.code, SIGNUP_CLOSED.message);
    } else {
      apiError(res, 401, SIGN_IN_REQUIRED.code, SIGN_IN_REQUIRED.message);
    }
    return;
  }
  if (!wpOnboardingEnabled()) {
    apiError(res, 503, 'WP_ONBOARDING_OFF', WP_ONBOARDING_OFF_MESSAGE);
    return;
  }
  next();
}
