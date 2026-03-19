import type { Response } from "express";
import { randomUUID } from "crypto";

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
  return `req_${randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

/**
 * Send a consistent API response envelope.
 */
export function apiResponse(
  res: Response,
  statusCode: number,
  data?: any,
  error?: ApiErrorBody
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
 * Shorthand for error responses.
 */
export function apiError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
  details?: Record<string, any>
): void {
  apiResponse(res, statusCode, undefined, { code, message, details });
}
