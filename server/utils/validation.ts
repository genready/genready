import { z } from 'zod';
import validator from 'validator';

// Constants for validation limits
export const VALIDATION_LIMITS = {
  // String lengths
  MIN_USERNAME: 3,
  MAX_USERNAME: 30,
  MIN_PASSWORD: 8,
  MAX_PASSWORD: 128,
  MAX_EMAIL: 255,
  MAX_URL: 2048,
  MAX_TEXT_SHORT: 255,
  MAX_TEXT_MEDIUM: 1000,
  MAX_TEXT_LONG: 5000,
  MAX_HTML_CONTENT: 50000,

  // File upload limits
  MAX_FILE_SIZE: 10 * 1024 * 1024, // 10MB
  MAX_IMAGE_SIZE: 5 * 1024 * 1024, // 5MB
  MAX_DOCUMENT_SIZE: 10 * 1024 * 1024, // 10MB

  // Request limits
  MAX_JSON_PAYLOAD: 1024 * 1024, // 1MB
  MAX_ARRAY_LENGTH: 1000,
  MAX_OBJECT_DEPTH: 10,

  // Rate limits
  MAX_REQUESTS_PER_MINUTE: 60,
  MAX_FAILED_ATTEMPTS: 5,
};

// Allowed file types
// Note: SVG is intentionally excluded from images. SVG is XML and can carry
// <script>, event-handler attributes, or external <use>/<foreignObject>
// references — a real stored-XSS vector for avatar/logo uploads served
// same-origin. fileUpload.ts's scanForVirus() only pattern-scans the first
// 10KB of a file, which isn't a reliable substitute for excluding the type.
export const ALLOWED_FILE_TYPES = {
  images: ['image/jpeg', 'image/png', 'image/gif', 'image/webp'],
  documents: [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain',
  ],
  spreadsheets: [
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
  ],
  archives: [
    'application/zip',
    'application/x-rar-compressed',
    'application/x-tar',
    'application/gzip',
  ],
};

// Common regex patterns for validation
export const VALIDATION_PATTERNS = {
  USERNAME: /^[a-zA-Z0-9_-]+$/,
  ALPHANUMERIC: /^[a-zA-Z0-9]+$/,
  LETTERS_ONLY: /^[a-zA-Z]+$/,
  NUMBERS_ONLY: /^[0-9]+$/,
  NO_SPECIAL_CHARS: /^[a-zA-Z0-9\s]+$/,
  PHONE_INTL: /^\+?[1-9]\d{1,14}$/,
  PHONE_US: /^(\+1|1)?[-.\s]?\(?[0-9]{3}\)?[-.\s]?[0-9]{3}[-.\s]?[0-9]{4}$/,
  ZIP_US: /^\d{5}(-\d{4})?$/,
  SSN: /^\d{3}-?\d{2}-?\d{4}$/,
  CREDIT_CARD: /^\d{13,19}$/,
  HEX_COLOR: /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/,
  IPV4: /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/,
  IPV6: /^(?:[A-Fa-f0-9]{1,4}:){7}[A-Fa-f0-9]{1,4}$/,
  UUID: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  SLUG: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  // XSS detection patterns
  SCRIPT_TAG: /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  ON_EVENT: /on\w+\s*=\s*["'][^"']*["']/gi,
  JAVASCRIPT_URI: /javascript\s*:/gi,
  DATA_URI_SCRIPT: /data:[^,]*script/gi,
};

// Suspicious patterns that might indicate attacks
// NOTE: Using functions to create new regex instances to avoid state issues with global flags
export const SUSPICIOUS_PATTERNS = {
  SQL_INJECTION: () =>
    /(\b(union|select|insert|update|delete|drop|create|alter|exec|execute|script|javascript|eval)\b)|(-{2})|(\|\|)|(\/\*)|(\*\/)/gi,
  PATH_TRAVERSAL: () => /(\.\.[\/\\])|(%2e%2e)|(\.\.)|(\.\.\/)|(\.\.\%2f)/gi,
  COMMAND_INJECTION: () => /([;&|`])|(\$\()|(\${)|(&&)|(\|\|)/g,
  XXE_INJECTION: () => /<!DOCTYPE[^>]*\[.*\]>/gi,
  LDAP_INJECTION: () => /[*()\\\/]/g,
  XPATH_INJECTION: () => /['"\/\[\]()=<>@*]/g,
  NULL_BYTE: () => /%00|\x00|\0/g,
};

// Email validation with additional security checks
export const emailValidator = z
  .string()
  .email('Invalid email format')
  .max(VALIDATION_LIMITS.MAX_EMAIL, `Email cannot exceed ${VALIDATION_LIMITS.MAX_EMAIL} characters`)
  .toLowerCase()
  .transform((email) => email.trim())
  .refine((email) => {
    // Additional email validation using validator.js
    return validator.isEmail(email, {
      allow_display_name: false,
      require_display_name: false,
      allow_utf8_local_part: false,
      require_tld: true,
      allow_ip_domain: false,
      domain_specific_validation: false,
      blacklisted_chars: '',
    });
  }, 'Invalid email format')
  .refine((email) => {
    // Check for suspicious patterns in email
    const localPart = email.split('@')[0];
    return (
      !SUSPICIOUS_PATTERNS.SQL_INJECTION().test(localPart) &&
      !SUSPICIOUS_PATTERNS.COMMAND_INJECTION().test(localPart)
    );
  }, 'Email contains invalid characters');

// Enhanced password validation
export const passwordValidator = z
  .string()
  .min(
    VALIDATION_LIMITS.MIN_PASSWORD,
    `Password must be at least ${VALIDATION_LIMITS.MIN_PASSWORD} characters`,
  )
  .max(
    VALIDATION_LIMITS.MAX_PASSWORD,
    `Password cannot exceed ${VALIDATION_LIMITS.MAX_PASSWORD} characters`,
  )
  .refine((password) => /[0-9]/.test(password), 'Password must contain at least one number')
  .refine(
    (password) => /[^A-Za-z0-9]/.test(password),
    'Password must contain at least one special character',
  )
  .refine((password) => {
    // Check against common weak passwords
    const weakPasswords = [
      'password',
      '12345678',
      'qwerty',
      'abc123',
      'password123',
      'admin',
      'letmein',
      'welcome',
      'monkey',
      '1234567890',
      'password1',
      'password!',
      'Password1',
      'password1!',
      'Welcome123',
      'Admin123',
      'root',
      'toor',
      'pass',
      'passwd',
    ];
    return !weakPasswords.some((weak) => password.toLowerCase().includes(weak));
  }, 'Password is too common. Please choose a stronger password')
  .refine((password) => {
    // Check for sequential characters
    const sequential = ['12345', '23456', '34567', 'abcde', 'bcdef', 'qwerty', 'asdfg'];
    return !sequential.some((seq) => password.toLowerCase().includes(seq));
  }, 'Password contains sequential characters')
  .refine((password) => {
    // Check for repeated characters
    const hasRepeats = /(.)\1{2,}/.test(password);
    return !hasRepeats;
  }, 'Password contains too many repeated characters');

// Username validation
export const usernameValidator = z
  .string()
  .min(
    VALIDATION_LIMITS.MIN_USERNAME,
    `Username must be at least ${VALIDATION_LIMITS.MIN_USERNAME} characters`,
  )
  .max(
    VALIDATION_LIMITS.MAX_USERNAME,
    `Username cannot exceed ${VALIDATION_LIMITS.MAX_USERNAME} characters`,
  )
  .regex(
    VALIDATION_PATTERNS.USERNAME,
    'Username can only contain letters, numbers, hyphens and underscores',
  )
  .transform((username) => username.trim().toLowerCase())
  .refine((username) => {
    // Block reserved usernames
    const reserved = ['admin', 'root', 'administrator', 'system', 'api', 'null', 'undefined'];
    return !reserved.includes(username);
  }, 'This username is reserved');

// URL validation with enhanced security
export const urlValidator = z
  .string()
  .max(VALIDATION_LIMITS.MAX_URL, `URL cannot exceed ${VALIDATION_LIMITS.MAX_URL} characters`)
  .url('Invalid URL format')
  .refine((url) => {
    try {
      const urlObj = new URL(url);
      // Only allow http and https protocols
      return ['http:', 'https:'].includes(urlObj.protocol);
    } catch {
      return false;
    }
  }, 'Only HTTP and HTTPS protocols are allowed')
  .refine((url) => {
    // Check for suspicious patterns
    return (
      !SUSPICIOUS_PATTERNS.PATH_TRAVERSAL().test(url) &&
      !SUSPICIOUS_PATTERNS.COMMAND_INJECTION().test(url) &&
      !url.includes('@')
    ); // Prevent username in URL attacks
  }, 'URL contains suspicious patterns');

// Phone number validators
export const phoneNumberValidator = z
  .string()
  .transform((phone) => phone.replace(/[\s()-]/g, ''))
  .refine(
    (phone) => validator.isMobilePhone(phone, 'any', { strictMode: false }),
    'Invalid phone number',
  );

export const usPhoneNumberValidator = z
  .string()
  .transform((phone) => phone.replace(/[\s()-]/g, ''))
  .refine((phone) => VALIDATION_PATTERNS.PHONE_US.test(phone), 'Invalid US phone number format');

// Date validators
export const dateValidator = z
  .string()
  .refine((date) => validator.isDate(date), 'Invalid date format');

export const futureDateValidator = z
  .string()
  .refine((date) => validator.isDate(date), 'Invalid date format')
  .refine((date) => new Date(date) > new Date(), 'Date must be in the future');

export const pastDateValidator = z
  .string()
  .refine((date) => validator.isDate(date), 'Invalid date format')
  .refine((date) => new Date(date) < new Date(), 'Date must be in the past');

export const birthDateValidator = z
  .string()
  .refine((date) => validator.isDate(date), 'Invalid date format')
  .refine((date) => {
    const birth = new Date(date);
    const today = new Date();
    const age = today.getFullYear() - birth.getFullYear();
    return age >= 0 && age <= 150;
  }, 'Invalid birth date');

// Credit card validation
export const creditCardValidator = z
  .string()
  .transform((card) => card.replace(/[\s-]/g, ''))
  .refine((card) => validator.isCreditCard(card), 'Invalid credit card number');

// UUID validation
export const uuidValidator = z
  .string()
  .refine((uuid) => validator.isUUID(uuid), 'Invalid UUID format');

// IP address validators
export const ipAddressValidator = z
  .string()
  .refine((ip) => validator.isIP(ip), 'Invalid IP address');

export const ipv4Validator = z
  .string()
  .refine((ip) => validator.isIP(ip, 4), 'Invalid IPv4 address');

export const ipv6Validator = z
  .string()
  .refine((ip) => validator.isIP(ip, 6), 'Invalid IPv6 address');

// JSON validation
export const jsonValidator = z
  .string()
  .refine((json) => {
    try {
      JSON.parse(json);
      return true;
    } catch {
      return false;
    }
  }, 'Invalid JSON format')
  .transform((json) => JSON.parse(json));

// Hex color validation
export const hexColorValidator = z
  .string()
  .refine((color) => validator.isHexColor(color), 'Invalid hex color format');

// Slug validation for SEO-friendly URLs
export const slugValidator = z
  .string()
  .regex(VALIDATION_PATTERNS.SLUG, 'Invalid slug format')
  .max(100, 'Slug cannot exceed 100 characters');

// Generic text validators with XSS prevention
export const textValidator = (maxLength: number = VALIDATION_LIMITS.MAX_TEXT_MEDIUM) =>
  z
    .string()
    .max(maxLength, `Text cannot exceed ${maxLength} characters`)
    .transform((text) => text.trim())
    .refine((text) => {
      // Check for XSS patterns
      return (
        !VALIDATION_PATTERNS.SCRIPT_TAG.test(text) &&
        !VALIDATION_PATTERNS.ON_EVENT.test(text) &&
        !VALIDATION_PATTERNS.JAVASCRIPT_URI.test(text)
      );
    }, 'Text contains potentially unsafe content');

// HTML content validator (for rich text editors)
export const htmlContentValidator = z
  .string()
  .max(
    VALIDATION_LIMITS.MAX_HTML_CONTENT,
    `Content cannot exceed ${VALIDATION_LIMITS.MAX_HTML_CONTENT} characters`,
  );

// File validation schemas
export const fileValidator = (allowedTypes: string[], maxSize: number) =>
  z.object({
    filename: z
      .string()
      .max(255, 'Filename too long')
      .refine((name) => {
        // Check for path traversal attempts
        return !SUSPICIOUS_PATTERNS.PATH_TRAVERSAL().test(name) && !name.includes('\0'); // Null byte injection
      }, 'Invalid filename'),
    mimetype: z
      .string()
      .refine(
        (type) => allowedTypes.includes(type),
        `File type not allowed. Allowed types: ${allowedTypes.join(', ')}`,
      ),
    size: z.number().max(maxSize, `File size cannot exceed ${maxSize / (1024 * 1024)}MB`),
    buffer: z.any().optional(), // File buffer for content scanning
  });

export const imageFileValidator = fileValidator(
  ALLOWED_FILE_TYPES.images,
  VALIDATION_LIMITS.MAX_IMAGE_SIZE,
);

export const documentFileValidator = fileValidator(
  ALLOWED_FILE_TYPES.documents,
  VALIDATION_LIMITS.MAX_DOCUMENT_SIZE,
);

// Array validation with length limits
export const arrayValidator = <T>(
  schema: z.ZodSchema<T>,
  maxLength: number = VALIDATION_LIMITS.MAX_ARRAY_LENGTH,
) => z.array(schema).max(maxLength, `Array cannot contain more than ${maxLength} items`);

// Object depth validation to prevent DoS
export const validateObjectDepth = (
  obj: any,
  maxDepth: number = VALIDATION_LIMITS.MAX_OBJECT_DEPTH,
): boolean => {
  const checkDepth = (o: any, currentDepth: number): boolean => {
    if (currentDepth > maxDepth) return false;
    if (typeof o !== 'object' || o === null) return true;

    return Object.values(o).every((value) => checkDepth(value, currentDepth + 1));
  };

  return checkDepth(obj, 0);
};

// SQL injection prevention for dynamic queries
export const sanitizeSqlInput = (input: string): string => {
  // Basic SQL escape - should be used alongside parameterized queries
  return input
    .replace(/'/g, "''")
    .replace(/;/g, '')
    .replace(/--/g, '')
    .replace(/\/\*/g, '')
    .replace(/\*\//g, '');
};

// Input normalization to prevent Unicode attacks
export const normalizeInput = (input: string): string => {
  // Normalize Unicode characters
  const normalized = input.normalize('NFC');

  // Remove zero-width characters
  const zeroWidth = /[\u200B\u200C\u200D\uFEFF]/g;
  const cleaned = normalized.replace(zeroWidth, '');

  // Remove control characters except newline and tab
  const controlChars = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
  return cleaned.replace(controlChars, '');
};

// Alphanumeric validation with configurable options
export const alphanumericValidator = (options?: {
  allowSpaces?: boolean;
  allowDashes?: boolean;
  allowUnderscores?: boolean;
  minLength?: number;
  maxLength?: number;
}) => {
  const {
    allowSpaces = false,
    allowDashes = false,
    allowUnderscores = false,
    minLength = 1,
    maxLength = 100,
  } = options || {};

  let pattern = '^[a-zA-Z0-9';
  if (allowSpaces) pattern += '\\s';
  if (allowDashes) pattern += '-';
  if (allowUnderscores) pattern += '_';
  pattern += ']+$';

  return z
    .string()
    .min(minLength, `Must be at least ${minLength} characters`)
    .max(maxLength, `Cannot exceed ${maxLength} characters`)
    .regex(new RegExp(pattern), 'Contains invalid characters');
};

// Boolean validation that handles string inputs
export const booleanValidator = z.union([
  z.boolean(),
  z.string().transform((val) => val.toLowerCase() === 'true' || val === '1'),
  z.number().transform((val) => val === 1),
]);

// Number validators with range checks
export const integerValidator = (min?: number, max?: number) => {
  let validator = z.number().int('Must be an integer');
  if (min !== undefined) validator = validator.min(min, `Must be at least ${min}`);
  if (max !== undefined) validator = validator.max(max, `Cannot exceed ${max}`);
  return validator;
};

export const floatValidator = (min?: number, max?: number, precision?: number) => {
  let validator: z.ZodTypeAny = z.number();
  if (min !== undefined) validator = (validator as z.ZodNumber).min(min, `Must be at least ${min}`);
  if (max !== undefined) validator = (validator as z.ZodNumber).max(max, `Cannot exceed ${max}`);
  if (precision !== undefined) {
    validator = (validator as z.ZodNumber).transform(
      (val) => Math.round(val * Math.pow(10, precision)) / Math.pow(10, precision),
    );
  }
  return validator;
};

// Percentage validation (0-100)
export const percentageValidator = z
  .number()
  .min(0, 'Percentage must be at least 0')
  .max(100, 'Percentage cannot exceed 100');

// Currency validation
export const currencyValidator = z
  .number()
  .min(0, 'Amount must be positive')
  .refine((val) => val >= 0, 'Amount must be positive')
  .transform((val) => Math.round(val * 100) / 100); // Round to 2 decimal places

// Enum validation with case insensitive matching
export const enumValidator = <T extends string>(values: readonly T[]) =>
  z
    .string()
    .transform((val) => val.toLowerCase() as T)
    .refine((val) => values.map((v) => v.toLowerCase()).includes(val), {
      message: `Must be one of: ${values.join(', ')}`,
    });

// Composite validators for common use cases
export const addressValidator = z.object({
  street: textValidator(100),
  city: textValidator(50),
  state: textValidator(50),
  zipCode: z.string().regex(VALIDATION_PATTERNS.ZIP_US, 'Invalid ZIP code').optional(),
  country: textValidator(50),
});

export const personNameValidator = z.object({
  firstName: z
    .string()
    .max(50, 'First name cannot exceed 50 characters')
    .transform((text) => text.trim())
    .refine(
      (text) => VALIDATION_PATTERNS.LETTERS_ONLY.test(text),
      'First name can only contain letters',
    ),
  lastName: z
    .string()
    .max(50, 'Last name cannot exceed 50 characters')
    .transform((text) => text.trim())
    .refine(
      (text) => VALIDATION_PATTERNS.LETTERS_ONLY.test(text),
      'Last name can only contain letters',
    ),
  middleName: z
    .string()
    .max(50, 'Middle name cannot exceed 50 characters')
    .transform((text) => text.trim())
    .refine(
      (text) => VALIDATION_PATTERNS.LETTERS_ONLY.test(text),
      'Middle name can only contain letters',
    )
    .optional(),
});

// Export a validation error formatter
export const formatValidationErrors = (errors: z.ZodError): Record<string, string[]> => {
  const formatted: Record<string, string[]> = {};

  errors.errors.forEach((error) => {
    const path = error.path.join('.');
    if (!formatted[path]) {
      formatted[path] = [];
    }
    formatted[path].push(error.message);
  });

  return formatted;
};

// Validation middleware helper
export const createValidationMiddleware = (schema: z.ZodSchema) => {
  return (req: any, res: any, next: any) => {
    try {
      const validated = schema.parse(req.body);
      req.body = validated;
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: 'Validation failed',
          errors: formatValidationErrors(error),
        });
      }
      next(error);
    }
  };
};

// Export all validators and utilities
export default {
  // Basic validators
  emailValidator,
  passwordValidator,
  usernameValidator,
  urlValidator,
  phoneNumberValidator,
  usPhoneNumberValidator,

  // Date validators
  dateValidator,
  futureDateValidator,
  pastDateValidator,
  birthDateValidator,

  // Financial validators
  creditCardValidator,
  currencyValidator,

  // Technical validators
  uuidValidator,
  ipAddressValidator,
  ipv4Validator,
  ipv6Validator,
  jsonValidator,
  hexColorValidator,
  slugValidator,

  // Text validators
  textValidator,
  htmlContentValidator,
  alphanumericValidator,

  // File validators
  fileValidator,
  imageFileValidator,
  documentFileValidator,

  // Number validators
  integerValidator,
  floatValidator,
  percentageValidator,
  booleanValidator,

  // Composite validators
  arrayValidator,
  enumValidator,
  addressValidator,
  personNameValidator,

  // Utilities
  validateObjectDepth,
  sanitizeSqlInput,
  normalizeInput,
  formatValidationErrors,
  createValidationMiddleware,

  // Constants
  VALIDATION_LIMITS,
  ALLOWED_FILE_TYPES,
  VALIDATION_PATTERNS,
  SUSPICIOUS_PATTERNS,
};
