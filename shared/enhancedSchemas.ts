import { z } from 'zod';
import { 
  sanitizedEmailValidator,
  sanitizedUsernameValidator,
  sanitizedUrlValidator,
  sanitizedTextValidator,
  sanitizedRichTextValidator
} from '../server/utils/sanitization';
import {
  passwordValidator,
  phoneNumberValidator,
  normalizeInput,
  VALIDATION_LIMITS,
  SUSPICIOUS_PATTERNS
} from '../server/utils/validation';

// Enhanced registration schema with comprehensive validation and sanitization
export const enhancedRegisterUserSchema = z.object({
  username: sanitizedUsernameValidator
    .refine((username) => {
      // Additional check for reserved usernames
      const reserved = ['admin', 'root', 'administrator', 'system', 'api', 'null', 'undefined', 'moderator', 'support'];
      return !reserved.includes(username.toLowerCase());
    }, 'This username is reserved')
    .refine((username) => {
      // Check for impersonation attempts
      const suspiciousPatterns = ['adm1n', 'r00t', 'admin_', '_admin'];
      return !suspiciousPatterns.some(pattern => username.toLowerCase().includes(pattern));
    }, 'Username contains suspicious patterns'),
    
  password: passwordValidator
    .refine((password) => {
      // Check password doesn't contain username (will be checked in the full object validation)
      return true; // Placeholder, actual check below
    }, 'Password cannot contain username'),
    
  email: sanitizedEmailValidator
    .refine((email) => {
      // Check for disposable email domains
      const disposableDomains = ['tempmail.com', 'throwaway.email', '10minutemail.com', 'guerrillamail.com'];
      const domain = email.split('@')[1];
      return !disposableDomains.includes(domain);
    }, 'Disposable email addresses are not allowed')
    .refine((email) => {
      // Check for suspicious patterns in email
      return !SUSPICIOUS_PATTERNS.SQL_INJECTION().test(email) &&
             !SUSPICIOUS_PATTERNS.COMMAND_INJECTION().test(email);
    }, 'Email contains invalid characters'),
    
  role: z.enum(['user', 'moderator']).optional().default('user'), // Never allow 'admin' role in registration
  
  // Additional fields for enhanced security
  captchaToken: z.string().min(1, 'CAPTCHA verification required').optional(),
  agreedToTerms: z.boolean().refine(val => val === true, 'You must agree to the terms of service'),
  marketingOptIn: z.boolean().optional().default(false),
}).refine((data) => {
  // Cross-field validation: password shouldn't contain username
  return !data.password.toLowerCase().includes(data.username.toLowerCase());
}, {
  message: 'Password cannot contain username',
  path: ['password']
});

// Enhanced login schema with rate limiting preparation
export const enhancedLoginUserSchema = z.object({
  username: sanitizedUsernameValidator,
  password: z.string().min(1, 'Password is required').max(VALIDATION_LIMITS.MAX_PASSWORD),
  captchaToken: z.string().min(1, 'CAPTCHA verification required').optional(),
  rememberMe: z.boolean().optional().default(false),
  deviceFingerprint: z.string().optional(), // For device tracking
});

// Enhanced password reset request schema
export const enhancedRequestPasswordResetSchema = z.object({
  email: sanitizedEmailValidator,
  captchaToken: z.string().min(1, 'CAPTCHA verification required'),
  reason: sanitizedTextValidator(500).optional(), // Optional reason for audit
});

// Enhanced password reset schema
export const enhancedResetPasswordSchema = z.object({
  token: z.string()
    .min(32, 'Invalid reset token')
    .max(128, 'Invalid reset token')
    .regex(/^[a-zA-Z0-9]+$/, 'Invalid reset token format'),
  password: passwordValidator,
  confirmPassword: z.string(),
  captchaToken: z.string().min(1, 'CAPTCHA verification required'),
}).refine((data) => data.password === data.confirmPassword, {
  message: "Passwords don't match",
  path: ['confirmPassword'],
});

// Enhanced analysis report schema with URL validation
export const enhancedInsertAnalysisReportSchema = z.object({
  userId: z.string().uuid('Invalid user ID').optional(),
  url: sanitizedUrlValidator
    .refine((url) => {
      // Additional URL validation
      try {
        const urlObj = new URL(url);
        // Block local/private URLs
        const blockedHosts = ['localhost', '127.0.0.1', '0.0.0.0', '192.168', '10.', '172.16'];
        return !blockedHosts.some(host => urlObj.hostname.includes(host));
      } catch {
        return false;
      }
    }, 'URL must be publicly accessible')
    .refine((url) => {
      // Check URL length
      return url.length <= VALIDATION_LIMITS.MAX_URL;
    }, `URL cannot exceed ${VALIDATION_LIMITS.MAX_URL} characters`),
  metadata: z.object({
    source: z.string().optional(),
    tags: z.array(z.string().max(50)).max(10).optional(),
    priority: z.enum(['low', 'medium', 'high']).optional(),
  }).optional(),
});

// Enhanced content configuration schema
export const enhancedInsertContentConfigSchema = z.object({
  id: z.string()
    .max(100)
    .regex(/^[a-zA-Z0-9_-]+$/, 'ID can only contain alphanumeric characters, hyphens, and underscores'),
  pageName: sanitizedTextValidator(100)
    .refine(val => val.length > 0, 'Page name is required'),
  sectionKey: sanitizedTextValidator(100)
    .refine(val => val.length > 0, 'Section key is required'),
  content: sanitizedRichTextValidator(10000), // Rich text with 10KB limit
  contentType: z.enum(['text', 'heading', 'subheading', 'description', 'html', 'markdown']),
});

// Enhanced AI prompt schema with injection prevention
export const enhancedInsertAIPromptSchema = z.object({
  name: z.string()
    .max(100, 'Name cannot exceed 100 characters')
    .transform((text) => text.trim())
    .refine((name) => /^[a-zA-Z0-9_-]+$/.test(name), 'Name can only contain alphanumeric characters, hyphens, and underscores'),
  description: sanitizedTextValidator(500),
  prompt: z.string()
    .max(5000, 'Prompt cannot exceed 5000 characters')
    .transform((prompt) => normalizeInput(prompt))
    .refine((prompt) => {
      // Check for injection attempts in prompts
      return !SUSPICIOUS_PATTERNS.COMMAND_INJECTION().test(prompt);
    }, 'Prompt contains suspicious patterns'),
  isActive: z.enum(['true', 'false']).transform(val => val === 'true'),
  parameters: z.object({
    temperature: z.number().min(0).max(2).optional(),
    maxTokens: z.number().min(1).max(4000).optional(),
    topP: z.number().min(0).max(1).optional(),
  }).optional(),
});

// Enhanced app settings schema
export const enhancedInsertAppSettingSchema = z.object({
  id: z.string()
    .max(100)
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Setting ID can only contain alphanumeric characters, dots, hyphens, and underscores'),
  value: z.string()
    .max(1000, 'Setting value cannot exceed 1000 characters')
    .transform((val) => normalizeInput(val)),
  description: sanitizedTextValidator(500).optional(),
  type: z.enum(['string', 'number', 'boolean', 'json']).optional(),
});

// User profile update schema
export const enhancedUpdateUserProfileSchema = z.object({
  name: z.string()
    .max(100, 'Name cannot exceed 100 characters')
    .transform((text) => text.trim())
    .refine((name) => /^[a-zA-Z\s'-]+$/.test(name), 'Name can only contain letters, spaces, hyphens, and apostrophes')
    .optional(),
  email: sanitizedEmailValidator.optional(),
  avatar: sanitizedUrlValidator.optional(),
  phone: phoneNumberValidator.optional(),
  bio: sanitizedTextValidator(500).optional(),
  preferences: z.object({
    language: z.enum(['en', 'es', 'fr', 'de', 'ja', 'zh']).optional(),
    timezone: z.string().max(50).optional(),
    notifications: z.object({
      email: z.boolean().optional(),
      push: z.boolean().optional(),
      sms: z.boolean().optional(),
    }).optional(),
  }).optional(),
});

// API key creation schema
export const enhancedCreateAPIKeySchema = z.object({
  name: z.string()
    .max(100, 'Name cannot exceed 100 characters')
    .transform((text) => text.trim())
    .refine((name) => /^[a-zA-Z0-9\s_-]+$/.test(name), 'Name can only contain alphanumeric characters, spaces, hyphens, and underscores'),
  description: sanitizedTextValidator(500).optional(),
  permissions: z.array(z.enum(['read', 'write', 'delete', 'admin'])).min(1).max(4),
  expiresIn: z.enum(['30d', '90d', '1y', 'never']).optional().default('90d'),
  ipWhitelist: z.array(z.string().ip()).max(10).optional(),
});

// Comment/feedback schema
export const enhancedInsertCommentSchema = z.object({
  content: sanitizedTextValidator(1000),
  parentId: z.string().uuid().optional(),
  reportId: z.string().uuid(),
  rating: z.number().min(1).max(5).optional(),
  metadata: z.object({
    edited: z.boolean().optional(),
    editedAt: z.string().datetime().optional(),
  }).optional(),
});

// Search query schema
export const enhancedSearchQuerySchema = z.object({
  query: z.string()
    .min(2, 'Search query must be at least 2 characters')
    .max(200, 'Search query cannot exceed 200 characters')
    .transform((text) => text.trim())
    .refine((query: string) => {
      // Prevent regex DoS attacks
      const dangerousRegexPatterns = /(\{[\d,]+\})|(\+{2,})|(\*{2,})/;
      return !dangerousRegexPatterns.test(query);
    }, 'Search query contains invalid patterns'),
  filters: z.object({
    status: z.enum(['all', 'processing', 'completed', 'failed']).optional(),
    dateFrom: z.string().datetime().optional(),
    dateTo: z.string().datetime().optional(),
    userId: z.string().uuid().optional(),
    tags: z.array(z.string().max(50)).max(10).optional(),
  }).optional(),
  pagination: z.object({
    page: z.number().min(1).max(1000).optional().default(1),
    limit: z.number().min(1).max(100).optional().default(20),
    sortBy: z.enum(['createdAt', 'updatedAt', 'status', 'score']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
  }).optional(),
});

// Batch operation schema
export const enhancedBatchOperationSchema = z.object({
  operation: z.enum(['delete', 'update', 'export']),
  ids: z.array(z.string().uuid()).min(1).max(100),
  data: z.any().optional(), // Data for update operations
  confirmation: z.string().optional(), // Required for destructive operations
}).refine((data) => {
  // Require confirmation for destructive operations
  if (data.operation === 'delete') {
    return data.confirmation === 'DELETE';
  }
  return true;
}, {
  message: 'Please type DELETE to confirm this operation',
  path: ['confirmation'],
});

// File upload metadata schema
export const enhancedFileUploadSchema = z.object({
  filename: z.string()
    .max(255, 'Filename cannot exceed 255 characters')
    .transform((text) => text.trim())
    .refine((name) => /^[a-zA-Z0-9._-]+$/.test(name), 'Filename contains invalid characters'),
  mimetype: z.string()
    .regex(/^[a-zA-Z0-9]+\/[a-zA-Z0-9.-]+$/, 'Invalid MIME type'),
  size: z.number()
    .min(1, 'File cannot be empty')
    .max(VALIDATION_LIMITS.MAX_FILE_SIZE, `File size cannot exceed ${VALIDATION_LIMITS.MAX_FILE_SIZE / (1024 * 1024)}MB`),
  checksum: z.string().optional(), // For integrity verification
});

// Webhook configuration schema
export const enhancedWebhookConfigSchema = z.object({
  url: sanitizedUrlValidator,
  events: z.array(z.enum(['report.created', 'report.completed', 'report.failed', 'user.registered', 'user.deleted'])).min(1),
  secret: z.string().min(32, 'Webhook secret must be at least 32 characters').optional(),
  headers: z.record(z.string()).optional(),
  retryPolicy: z.object({
    maxRetries: z.number().min(0).max(5).optional().default(3),
    backoffMultiplier: z.number().min(1).max(10).optional().default(2),
  }).optional(),
  active: z.boolean().optional().default(true),
});

// Export all enhanced schemas
export default {
  // User authentication
  enhancedRegisterUserSchema,
  enhancedLoginUserSchema,
  enhancedRequestPasswordResetSchema,
  enhancedResetPasswordSchema,
  enhancedUpdateUserProfileSchema,
  
  // Content and analysis
  enhancedInsertAnalysisReportSchema,
  enhancedInsertContentConfigSchema,
  enhancedInsertAIPromptSchema,
  enhancedInsertAppSettingSchema,
  enhancedInsertCommentSchema,
  
  // Operations
  enhancedSearchQuerySchema,
  enhancedBatchOperationSchema,
  enhancedFileUploadSchema,
  
  // API and webhooks
  enhancedCreateAPIKeySchema,
  enhancedWebhookConfigSchema,
};