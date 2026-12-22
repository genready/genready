import type { NextFunction, Request, Response } from 'express';
import { redactSecretPath } from '@shared/redactSecretPath';
import { redactSensitive } from '../utils/redactSensitive';

/**
 * Logs each /api request with its JSON answer, cut to 80 chars. redactSensitive
 * hides tokens and keys in the body first, and redactSecretPath hides the token
 * in the path of an invite (the whole token fits in the 80 chars).
 */
export function createRequestLogger(write: (line: string) => void) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = Date.now();
    const path = req.path;
    let capturedJsonResponse: Record<string, unknown> | null | undefined = undefined;

    const originalResJson = res.json;
    res.json = function (bodyJson, ...args) {
      capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };

    res.on('finish', () => {
      const duration = Date.now() - start;
      if (!path.startsWith('/api')) return;

      // Signed-out visitors hit this on every page; it answers 200 with null.
      const isAnonymousAuthUserProbe =
        process.env.NODE_ENV === 'production' &&
        path === '/api/auth/user' &&
        res.statusCode === 200 &&
        capturedJsonResponse === null;
      if (isAnonymousAuthUserProbe) return;

      let logLine = `${req.method} ${redactSecretPath(path)} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(redactSensitive(capturedJsonResponse))}`;
      }
      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + '…';
      }
      write(logLine);
    });

    next();
  };
}
