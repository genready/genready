import type { NextFunction, Request, Response } from 'express';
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

/** Answers 503 before any other work when the switch is off. */
export function requireWpOnboarding(_req: Request, res: Response, next: NextFunction): void {
  if (!wpOnboardingEnabled()) {
    apiError(res, 503, 'WP_ONBOARDING_OFF', WP_ONBOARDING_OFF_MESSAGE);
    return;
  }
  next();
}
