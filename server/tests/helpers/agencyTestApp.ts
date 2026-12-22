import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'crypto';
import { bodyParseErrorHandler, jsonBodyParser } from '../../middleware/bodyParseError';

/**
 * An app for the account tests on a real database: the JSON body parser, the
 * cookie parser and the sessionId cookie, in the order of wpTestApp.ts, then
 * setupAuth (/api/auth/user and the Passport setup), then whatever `mount` adds
 * (the routers under test). The routers bring their own authentication.
 *
 * CSRF is not under test and is left out, so a POST needs no token.
 */
export async function agencyTestApp(
  mount: (app: express.Express) => void | Promise<void>,
): Promise<express.Express> {
  const { setupAuth } = await import('../../auth');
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
  setupAuth(app);
  await mount(app);
  return app;
}
