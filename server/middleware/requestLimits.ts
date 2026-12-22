import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { redactSecretPath } from '@shared/redactSecretPath';
import { VALIDATION_LIMITS, validateObjectDepth } from '../utils/validation';

// Request limit configuration
export const REQUEST_LIMITS = {
  // Body size limits
  MAX_JSON_SIZE: 1 * 1024 * 1024, // 1MB for JSON payloads
  MAX_URL_ENCODED_SIZE: 256 * 1024, // 256KB for URL-encoded forms
  MAX_RAW_BODY_SIZE: 10 * 1024 * 1024, // 10MB for raw bodies
  MAX_TEXT_SIZE: 1 * 1024 * 1024, // 1MB for text

  // Structural limits
  MAX_OBJECT_DEPTH: 10,
  // Large arrays are legitimate on a few endpoints (e.g. site-analysis
  // curation submits every selected URL at once, often several thousand).
  // The real abuse gate is MAX_JSON_SIZE (1 MB); this limit just guards
  // the validator itself from runaway recursion.
  MAX_ARRAY_LENGTH: 25000,
  MAX_OBJECT_KEYS: 100,
  MAX_STRING_LENGTH: 100000,
  MAX_PARAMETER_COUNT: 1000,

  // Time limits
  REQUEST_TIMEOUT: 30000, // 30 seconds
  SLOW_REQUEST_THRESHOLD: 5000, // 5 seconds

  // Rate limiting
  MAX_REQUESTS_PER_IP: 100,
  RATE_LIMIT_WINDOW: 60000, // 1 minute
};

// Custom error for request limit violations
export class RequestLimitError extends Error {
  constructor(
    message: string,
    public code: string,
    public limit?: number,
    public actual?: number,
  ) {
    super(message);
    this.name = 'RequestLimitError';
  }
}

// Deep object validation
export const validateRequestObject = (obj: any, path: string = ''): void => {
  // Check object depth
  if (!validateObjectDepth(obj, REQUEST_LIMITS.MAX_OBJECT_DEPTH)) {
    throw new RequestLimitError(
      'Object depth exceeds maximum allowed depth',
      'OBJECT_TOO_DEEP',
      REQUEST_LIMITS.MAX_OBJECT_DEPTH,
    );
  }

  // Recursive validation
  const validateRecursive = (value: any, currentPath: string, depth: number = 0): void => {
    // Check depth
    if (depth > REQUEST_LIMITS.MAX_OBJECT_DEPTH) {
      throw new RequestLimitError(
        `Object depth at ${currentPath} exceeds limit`,
        'OBJECT_TOO_DEEP',
        REQUEST_LIMITS.MAX_OBJECT_DEPTH,
        depth,
      );
    }

    // Handle arrays
    if (Array.isArray(value)) {
      if (value.length > REQUEST_LIMITS.MAX_ARRAY_LENGTH) {
        throw new RequestLimitError(
          `Array at ${currentPath} exceeds maximum length`,
          'ARRAY_TOO_LONG',
          REQUEST_LIMITS.MAX_ARRAY_LENGTH,
          value.length,
        );
      }

      value.forEach((item, index) => {
        validateRecursive(item, `${currentPath}[${index}]`, depth + 1);
      });
    }
    // Handle objects
    else if (value && typeof value === 'object') {
      const keys = Object.keys(value);

      if (keys.length > REQUEST_LIMITS.MAX_OBJECT_KEYS) {
        throw new RequestLimitError(
          `Object at ${currentPath} has too many keys`,
          'TOO_MANY_KEYS',
          REQUEST_LIMITS.MAX_OBJECT_KEYS,
          keys.length,
        );
      }

      keys.forEach((key) => {
        // Check for prototype pollution attempts
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          throw new RequestLimitError(
            `Dangerous key "${key}" detected at ${currentPath}`,
            'DANGEROUS_KEY',
          );
        }

        // Check key length
        if (key.length > 100) {
          throw new RequestLimitError(
            `Key name at ${currentPath} is too long`,
            'KEY_TOO_LONG',
            100,
            key.length,
          );
        }

        validateRecursive(value[key], `${currentPath}.${key}`, depth + 1);
      });
    }
    // Handle strings
    else if (typeof value === 'string') {
      if (value.length > REQUEST_LIMITS.MAX_STRING_LENGTH) {
        throw new RequestLimitError(
          `String at ${currentPath} exceeds maximum length`,
          'STRING_TOO_LONG',
          REQUEST_LIMITS.MAX_STRING_LENGTH,
          value.length,
        );
      }
    }
    // Handle numbers
    else if (typeof value === 'number') {
      // Check for Infinity and NaN
      if (!isFinite(value)) {
        throw new RequestLimitError(`Invalid number at ${currentPath}`, 'INVALID_NUMBER');
      }

      // Check for extremely large numbers
      if (Math.abs(value) > Number.MAX_SAFE_INTEGER) {
        throw new RequestLimitError(
          `Number at ${currentPath} exceeds safe integer range`,
          'NUMBER_TOO_LARGE',
        );
      }
    }
  };

  validateRecursive(obj, path);
};

// Request size limit middleware
export const requestSizeLimit = (options?: {
  jsonLimit?: number;
  urlEncodedLimit?: number;
  textLimit?: number;
  rawLimit?: number;
}) => {
  const limits = {
    jsonLimit: options?.jsonLimit || REQUEST_LIMITS.MAX_JSON_SIZE,
    urlEncodedLimit: options?.urlEncodedLimit || REQUEST_LIMITS.MAX_URL_ENCODED_SIZE,
    textLimit: options?.textLimit || REQUEST_LIMITS.MAX_TEXT_SIZE,
    rawLimit: options?.rawLimit || REQUEST_LIMITS.MAX_RAW_BODY_SIZE,
  };

  // Only a per-request check. A process-wide sum of declared lengths let one
  // client make every request answer 503 (audit run-3); the real body caps
  // are in express.json and express.urlencoded.
  return (req: Request, res: Response, next: NextFunction) => {
    // Check content length header
    const contentLength = parseInt(req.headers['content-length'] || '0');
    const contentType = req.headers['content-type'] || '';

    let maxSize = limits.rawLimit;

    if (contentType.includes('application/json')) {
      maxSize = limits.jsonLimit;
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      maxSize = limits.urlEncodedLimit;
    } else if (contentType.includes('text/')) {
      maxSize = limits.textLimit;
    }

    if (contentLength > maxSize) {
      return res.status(413).json({
        message: 'Request entity too large',
        code: 'PAYLOAD_TOO_LARGE',
        limit: maxSize,
        actual: contentLength,
      });
    }

    next();
  };
};

// Deep validation middleware
export const deepValidation = (req: Request, res: Response, next: NextFunction) => {
  try {
    // Validate request body
    if (req.body && typeof req.body === 'object') {
      validateRequestObject(req.body, 'body');
    }

    // Validate query parameters
    if (req.query && typeof req.query === 'object') {
      // Count total parameters
      const paramCount = Object.keys(req.query).length;
      if (paramCount > REQUEST_LIMITS.MAX_PARAMETER_COUNT) {
        throw new RequestLimitError(
          'Too many query parameters',
          'TOO_MANY_PARAMETERS',
          REQUEST_LIMITS.MAX_PARAMETER_COUNT,
          paramCount,
        );
      }

      validateRequestObject(req.query, 'query');
    }

    // Validate URL parameters
    if (req.params && typeof req.params === 'object') {
      validateRequestObject(req.params, 'params');
    }

    next();
  } catch (error) {
    if (error instanceof RequestLimitError) {
      return res.status(400).json({
        message: error.message,
        code: error.code,
        limit: error.limit,
        actual: error.actual,
      });
    }

    console.error('Deep validation error:', error);
    res.status(400).json({ message: 'Invalid request structure' });
  }
};

/**
 * A route allowed to run longer than the default request timeout. `path` is matched the way Express
 * routes it, and a ":name" segment matches any one segment.
 */
export interface TimeoutOverride {
  method: string;
  path: string;
  timeoutMs: number;
}

/**
 * A path as Express matches it by default: case-insensitive, trailing slash
 * optional. A loop, not /\/+$/: that regex is quadratic on a long slash run,
 * and this runs on every request.
 */
const routePath = (p: string): string => {
  let end = p.length;
  while (end > 1 && p.charCodeAt(end - 1) === 47 /* '/' */) end--;
  return p.slice(0, end).toLowerCase();
};

/** `path` is the result of routePath. */
const matchesRoute = (pattern: string, path: string): boolean => {
  const wanted = routePath(pattern).split('/');
  const given = path.split('/');
  return (
    wanted.length === given.length &&
    wanted.every((segment, i) => (segment.startsWith(':') ? given[i] !== '' : segment === given[i]))
  );
};

// Request timeout middleware
export const requestTimeout = (
  defaultTimeout: number = REQUEST_LIMITS.REQUEST_TIMEOUT,
  overrides: readonly TimeoutOverride[] = [],
) => {
  return (req: Request, res: Response, next: NextFunction) => {
    // Express routes case and trailing-slash variants to the same handler, so
    // match them the same way: an exact match gave '/api/v1/analyze/' the
    // short default and a 408 that refunded the credit (audit run-3).
    const path = routePath(req.path);
    const override = overrides.find((o) => o.method === req.method && matchesRoute(o.path, path));
    const timeout = override?.timeoutMs ?? defaultTimeout;
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        res.status(408).json({
          message: 'Request timeout',
          code: 'REQUEST_TIMEOUT',
          timeout: timeout,
        });
      }
    }, timeout);

    // Clear timeout when response is sent
    res.on('finish', () => clearTimeout(timer));
    res.on('close', () => clearTimeout(timer));

    next();
  };
};

// Slow request detection middleware
export const slowRequestDetection = (threshold: number = REQUEST_LIMITS.SLOW_REQUEST_THRESHOLD) => {
  return (req: Request, res: Response, next: NextFunction) => {
    const startTime = Date.now();

    res.on('finish', () => {
      const duration = Date.now() - startTime;

      if (duration > threshold) {
        console.warn('Slow request detected:', {
          method: req.method,
          path: redactSecretPath(req.path),
          duration: `${duration}ms`,
          ip: req.ip,
          userAgent: req.headers['user-agent'],
        });
      }
    });

    next();
  };
};

// Parameter pollution prevention
export const preventParameterPollution = (req: Request, res: Response, next: NextFunction) => {
  // Check for duplicate parameters
  const checkDuplicates = (obj: any, type: string) => {
    const seen = new Set<string>();
    const duplicates: string[] = [];

    for (const key in obj) {
      const lowerKey = key.toLowerCase();

      if (seen.has(lowerKey)) {
        duplicates.push(key);
      }
      seen.add(lowerKey);
    }

    if (duplicates.length > 0) {
      console.warn(`Parameter pollution detected in ${type}:`, duplicates);

      // Remove duplicates (keep first occurrence)
      duplicates.forEach((key) => {
        delete obj[key];
      });
    }
  };

  if (req.query) checkDuplicates(req.query, 'query');
  if (req.body && typeof req.body === 'object') checkDuplicates(req.body, 'body');

  next();
};

// JSON parsing error handler
export const jsonParsingErrorHandler = (
  err: any,
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (err instanceof SyntaxError && 'body' in err) {
    console.error('JSON parsing error:', {
      error: err.message,
      ip: req.ip,
      path: redactSecretPath(req.path),
    });

    return res.status(400).json({
      message: 'Invalid JSON in request body',
      code: 'INVALID_JSON',
    });
  }

  next(err);
};

// Create comprehensive request validation middleware stack
export const createRequestValidationStack = (options?: {
  jsonLimit?: number;
  urlEncodedLimit?: number;
  timeout?: number;
  timeoutOverrides?: readonly TimeoutOverride[];
  slowThreshold?: number;
  enableDeepValidation?: boolean;
}) => {
  const middlewares = [
    requestSizeLimit({
      jsonLimit: options?.jsonLimit,
      urlEncodedLimit: options?.urlEncodedLimit,
    }),
    requestTimeout(options?.timeout, options?.timeoutOverrides),
    slowRequestDetection(options?.slowThreshold),
    preventParameterPollution,
  ];

  if (options?.enableDeepValidation !== false) {
    middlewares.push(deepValidation);
  }

  return middlewares;
};

// Schema-based validation with size limits
export const createSchemaValidator = <T>(
  schema: z.ZodSchema<T>,
  options?: {
    maxSize?: number;
    maxDepth?: number;
  },
) => {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      // Check request size
      const bodyStr = JSON.stringify(req.body);
      const bodySize = Buffer.byteLength(bodyStr, 'utf8');

      if (options?.maxSize && bodySize > options.maxSize) {
        throw new RequestLimitError(
          'Request body exceeds size limit',
          'BODY_TOO_LARGE',
          options.maxSize,
          bodySize,
        );
      }

      // Check object depth
      if (options?.maxDepth) {
        if (!validateObjectDepth(req.body, options.maxDepth)) {
          throw new RequestLimitError(
            'Request body exceeds depth limit',
            'OBJECT_TOO_DEEP',
            options.maxDepth,
          );
        }
      }

      // Validate against schema
      const validated = schema.parse(req.body);
      req.body = validated;

      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: 'Validation failed',
          errors: error.errors,
        });
      }

      if (error instanceof RequestLimitError) {
        return res.status(400).json({
          message: error.message,
          code: error.code,
          limit: error.limit,
          actual: error.actual,
        });
      }

      console.error('Schema validation error:', error);
      res.status(500).json({ message: 'Validation error' });
    }
  };
};

// Export middleware and utilities
export default {
  requestSizeLimit,
  deepValidation,
  requestTimeout,
  slowRequestDetection,
  preventParameterPollution,
  jsonParsingErrorHandler,
  createRequestValidationStack,
  createSchemaValidator,
  validateRequestObject,
  RequestLimitError,
  REQUEST_LIMITS,
};
