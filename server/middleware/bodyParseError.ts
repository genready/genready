import type { NextFunction, Request, Response } from 'express';
import { apiError } from '../utils/apiResponse';

const INVALID_JSON = 'The request body is not valid JSON.';
const TOO_LARGE = 'The request body is too large.';

/**
 * Errors from express.json(), answered where they happen. Without this they
 * reached the global handler, which sends `err.message` raw: a malformed v1
 * body got {"message":"Unexpected end of JSON input"} with no envelope or
 * code. v1 routes get the API envelope; everything else a plain message.
 */
export function bodyParseErrorHandler(
  err: { type?: string },
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const tooLarge = err?.type === 'entity.too.large';
  if (err?.type !== 'entity.parse.failed' && !tooLarge) {
    next(err);
    return;
  }
  const status = tooLarge ? 413 : 400;
  const message = tooLarge ? TOO_LARGE : INVALID_JSON;
  if (req.path.startsWith('/api/v1/')) {
    apiError(res, status, tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON', message);
    return;
  }
  res.status(status).json({ message });
}
