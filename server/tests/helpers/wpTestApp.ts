import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'crypto';
import { bodyParseErrorHandler, jsonBodyParser } from '../../middleware/bodyParseError';
import { csrfMiddleware } from '../../middleware/csrf';

/**
 * The middleware that server/index.ts runs in front of /api/v1, in the same
 * order: the JSON body parser and its error handler, cookies, the sessionId
 * cookie, then global CSRF. Then the WordPress router at /api/v1. It leaves
 * out, among others, the CSP nonce, helmet, CORS, the global limiter,
 * mongoSanitize, compression, the urlencoded parser and the request logger.
 * Production trusts the loopback hop (Caddy); req.ip is the client address
 * Caddy writes. The tests use the number 1, which gives the same req.ip over
 * supertest's loopback connection, so a test sets the caller's address with
 * X-Forwarded-For.
 *
 * Importing server/index.ts would boot the app on a port, so this file copies
 * the order instead (see server/tests/csrf.routes.test.ts).
 */
export async function wpTestApp(): Promise<express.Express> {
  const { default: wpRouter } = await import('../../routes/apiV1Wp');
  const app = express();
  app.set('trust proxy', 1);
  app.use(jsonBodyParser);
  app.use(bodyParseErrorHandler);
  app.use(cookieParser());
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
