import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'crypto';
import { csrfMiddleware } from '../../middleware/csrf';

/**
 * The middleware that server/index.ts runs in front of /api/v1, in the same
 * order: cookies, the JSON body, the sessionId cookie, then global CSRF. Then
 * the WordPress router at /api/v1. Trust proxy is 'loopback', as in
 * production, so a test sets the caller's address with X-Forwarded-For.
 *
 * Importing server/index.ts would boot the app on a port, so this file copies
 * the order instead (see server/tests/csrf.routes.test.ts).
 */
export async function wpTestApp(): Promise<express.Express> {
  const { default: wpRouter } = await import('../../routes/apiV1Wp');
  const app = express();
  app.set('trust proxy', 'loopback');
  app.use(cookieParser());
  app.use(express.json());
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!req.cookies.sessionId) {
      const sessionId = randomBytes(32).toString('hex');
      res.cookie('sessionId', sessionId, { httpOnly: true, path: '/' });
      req.cookies.sessionId = sessionId;
    }
    next();
  });
  app.use(csrfMiddleware);
  app.use('/api/v1', wpRouter);
  return app;
}
