import type { NextFunction, Request, Response } from 'express';
import { isSelfHosted } from './mode';

export const NO_INDEX = 'noindex, nofollow';

/**
 * A self-hosted copy belongs to the people who run it. Search engines must
 * keep none of its answers, also when the server is open to the internet.
 */
export function noIndexInSelfHost(_req: Request, res: Response, next: NextFunction): void {
  if (isSelfHosted()) res.setHeader('X-Robots-Tag', NO_INDEX);
  next();
}
