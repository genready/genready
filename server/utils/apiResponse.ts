import type { Response } from 'express';
import type { ZodError } from 'zod';
import { randomUUID } from 'crypto';

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: Record<string, any>;
}

export interface ApiResponseEnvelope {
  data?: any;
  error?: ApiErrorBody;
  meta: {
    requestId: string;
    timestamp: string;
  };
}

/**
 * Generate a prefixed request ID.
 */
export function generateRequestId(): string {
  return `req_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

/**
 * Send a consistent API response envelope.
 */
export function apiResponse(
  res: Response,
  statusCode: number,
  data?: any,
  error?: ApiErrorBody,
): void {
  const requestId = (res as any).__requestId || generateRequestId();

  const envelope: ApiResponseEnvelope = {
    meta: {
      requestId,
      timestamp: new Date().toISOString(),
    },
  };

  if (error) {
    envelope.error = error;
  }
  if (data !== undefined) {
    envelope.data = data;
  }

  res.status(statusCode).json(envelope);
}

/**
 * Canonical API error codes. Use these instead of ad-hoc strings.
 */
export const API_ERROR_CODES = {
  // 400
  INVALID_URL: 'INVALID_URL',
  INVALID_SCOPE: 'INVALID_SCOPE',
  INVALID_ID: 'INVALID_ID',
  INVALID_FILTER: 'INVALID_FILTER',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  DOMAIN_NOT_VERIFIED: 'DOMAIN_NOT_VERIFIED',
  INVALID_COUNTRY: 'INVALID_COUNTRY',
  TOO_MANY_BRANDED: 'TOO_MANY_BRANDED',
  NOT_A_GAP: 'NOT_A_GAP',
  // 401
  UNAUTHORIZED: 'UNAUTHORIZED',
  // 402
  CREDITS_EXHAUSTED: 'CREDITS_EXHAUSTED',
  // 403
  FORBIDDEN: 'FORBIDDEN',
  PLAN_REQUIRED: 'PLAN_REQUIRED',
  // 404
  NOT_FOUND: 'NOT_FOUND',
  AI_TRACKING_DISABLED: 'AI_TRACKING_DISABLED',
  // 409
  NOT_CANCELLABLE: 'NOT_CANCELLABLE',
  SCAN_REQUIRED: 'SCAN_REQUIRED',
  PAGES_CHANGED: 'PAGES_CHANGED',
  SETUP_IN_PROGRESS: 'SETUP_IN_PROGRESS',
  BRIEF_LIMIT: 'BRIEF_LIMIT',
  BRIEF_EXISTS: 'BRIEF_EXISTS',
  BRIEF_IN_PROGRESS: 'BRIEF_IN_PROGRESS',
  BRIEF_NOT_OPEN: 'BRIEF_NOT_OPEN',
  // 422
  ANALYSIS_CANCELLED: 'ANALYSIS_CANCELLED',
  // 429
  RATE_LIMITED: 'RATE_LIMITED',
  // 500
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  ANALYSIS_FAILED: 'ANALYSIS_FAILED',
  // 502
  DRAFT_FAILED: 'DRAFT_FAILED',
  BRIEF_FAILED: 'BRIEF_FAILED',
  // 503
  LLM_UNAVAILABLE: 'LLM_UNAVAILABLE',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
} as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

/**
 * Shorthand for error responses.
 */
export function apiError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: Record<string, any>,
): void {
  apiResponse(res, statusCode, undefined, { code, message, details });
}

/**
 * A 429 with `Retry-After` and `details.retryAfterSeconds`, read from the
 * express-rate-limit window (`req.rateLimit.resetTime`). Falls back to
 * `fallbackSeconds` when the request has no limit info.
 */
export function apiRateLimited(
  req: object,
  res: Response,
  message: string,
  fallbackSeconds: number,
): void {
  const reset = (req as { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const seconds = reset
    ? Math.max(1, Math.ceil((reset.getTime() - Date.now()) / 1000))
    : fallbackSeconds;
  res.setHeader('Retry-After', String(seconds));
  apiError(res, 429, 'RATE_LIMITED', message, { retryAfterSeconds: seconds });
}

/**
 * Map a ZodError to the envelope `details` shape — ALL issues, not just
 * the first, so clients can fix a bad request in one round-trip.
 */
export function zodIssueDetails(error: ZodError): {
  issues: Array<{ field: string; message: string; code: string }>;
} {
  return {
    issues: error.issues.map((issue) => ({
      field: issue.path.join('.') || '(root)',
      message: issue.message,
      code: issue.code,
    })),
  };
}

/**
 * Credit-quota headers for billable endpoints. `remaining` accounts for
 * the request currently being served. Null for unlimited plans (no headers).
 */
export function creditHeaderValues(
  used: number,
  limit: number | null,
): Record<string, string> | null {
  if (limit === null) return null;
  return {
    'X-Credits-Limit': String(limit),
    'X-Credits-Remaining': String(Math.max(0, limit - used - 1)),
  };
}
