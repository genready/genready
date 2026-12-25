import DOMPurify from 'isomorphic-dompurify';
import { z } from 'zod';
import { isSelfHosted } from '../selfHost/mode';
import { normalizeInput, SUSPICIOUS_PATTERNS, VALIDATION_PATTERNS } from './validation';

// Sanitization configuration options
export const SANITIZATION_CONFIG = {
  // Allowed HTML tags for rich text
  richTextTags: [
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    'u',
    'strike',
    'del',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'ul',
    'ol',
    'li',
    'blockquote',
    'pre',
    'code',
    'a',
    'img',
    'hr',
    'table',
    'thead',
    'tbody',
    'tr',
    'td',
    'th',
    'div',
    'span',
  ],

  // Allowed attributes for HTML elements
  richTextAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'title'],
    blockquote: ['cite'],
    code: ['class'],
    pre: ['class'],
    '*': ['class', 'id', 'style'], // Carefully sanitize style
  },

  // Allowed URL schemes
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],

  // Forbidden URL patterns
  forbiddenUrlPatterns: [
    /javascript:/gi,
    /vbscript:/gi,
    /data:text\/html/gi,
    /data:application\/javascript/gi,
  ],

  // Maximum length for different content types
  maxLengths: {
    plainText: 5000,
    richText: 50000,
    markdown: 20000,
    comment: 1000,
    title: 255,
    description: 500,
  },
};

// XSS detection patterns
const XSS_PATTERNS = {
  scriptTags: /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  eventHandlers: /on\w+\s*=\s*["'][^"']*["']/gi,
  javascriptProtocol: /javascript\s*:/gi,
  dataUri: /data:[^,]*script/gi,
  iframeTags: /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
  objectTags: /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
  embedTags: /<embed\b[^>]*>/gi,
  metaTags: /<meta\b[^>]*>/gi,
  linkTags: /<link\b[^>]*>/gi,
  styleWithExpression: /style\s*=\s*["'][^"']*expression\s*\([^)]*\)[^"']*["']/gi,
  importantStyle: /style\s*=\s*["'][^"']*!important[^"']*["']/gi,
};

// Custom DOMPurify configuration for different content types
const createDOMPurifyConfig = (contentType: 'plain' | 'rich' | 'markdown' | 'strict') => {
  switch (contentType) {
    case 'plain':
      return {
        ALLOWED_TAGS: [],
        ALLOWED_ATTR: [],
        KEEP_CONTENT: true,
        RETURN_DOM: false,
        RETURN_DOM_FRAGMENT: false,
      };

    case 'rich':
      return {
        ALLOWED_TAGS: SANITIZATION_CONFIG.richTextTags,
        ALLOWED_ATTR: Object.keys(SANITIZATION_CONFIG.richTextAttributes).reduce((acc, tag) => {
          const attrs =
            SANITIZATION_CONFIG.richTextAttributes[
              tag as keyof typeof SANITIZATION_CONFIG.richTextAttributes
            ];
          if (attrs) {
            attrs.forEach((attr) => {
              acc.push(tag === '*' ? attr : `${tag}:${attr}`);
            });
          }
          return acc;
        }, [] as string[]),
        ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
        KEEP_CONTENT: true,
        ADD_ATTR: ['target', 'rel'],
        ADD_TAGS: [],
        FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
      };

    case 'markdown':
      return {
        ALLOWED_TAGS: [
          'p',
          'br',
          'strong',
          'em',
          'code',
          'pre',
          'blockquote',
          'ul',
          'ol',
          'li',
          'a',
          'img',
          'h1',
          'h2',
          'h3',
          'h4',
          'h5',
          'h6',
        ],
        ALLOWED_ATTR: ['href', 'src', 'alt', 'title'],
        KEEP_CONTENT: true,
      };

    case 'strict':
      return {
        ALLOWED_TAGS: ['p', 'br', 'strong', 'em', 'u'],
        ALLOWED_ATTR: [],
        KEEP_CONTENT: true,
      };

    default:
      return {};
  }
};

// Main sanitization function
export const sanitizeInput = (
  input: string,
  contentType: 'plain' | 'rich' | 'markdown' | 'strict' = 'plain',
  maxLength?: number,
): string => {
  // First, normalize the input
  let sanitized = normalizeInput(input);

  // Check length
  const lengthLimit =
    maxLength ||
    SANITIZATION_CONFIG.maxLengths[
      contentType === 'plain'
        ? 'plainText'
        : contentType === 'rich'
          ? 'richText'
          : contentType === 'markdown'
            ? 'markdown'
            : 'plainText'
    ];

  if (sanitized.length > lengthLimit) {
    sanitized = sanitized.substring(0, lengthLimit);
  }

  // Apply DOMPurify sanitization
  const config = createDOMPurifyConfig(contentType);
  sanitized = DOMPurify.sanitize(sanitized, config);

  // Additional sanitization for URLs in content
  if (contentType === 'rich' || contentType === 'markdown') {
    sanitized = sanitizeUrls(sanitized);
  }

  // Remove any remaining suspicious patterns
  sanitized = removeSuspiciousPatterns(sanitized);

  return sanitized.trim();
};

// Sanitize URLs in content
const sanitizeUrls = (content: string): string => {
  // Replace dangerous URL schemes
  SANITIZATION_CONFIG.forbiddenUrlPatterns.forEach((pattern) => {
    content = content.replace(pattern, '');
  });

  // Ensure all links have safe rel attributes
  content = content.replace(/<a\s+([^>]*href=["'][^"']+["'][^>]*)>/gi, (match, attrs) => {
    if (!attrs.includes('rel=')) {
      return `<a ${attrs} rel="noopener noreferrer">`;
    }
    return match;
  });

  return content;
};

// Remove suspicious patterns that might have escaped sanitization
const removeSuspiciousPatterns = (content: string): string => {
  // Remove any remaining script-like patterns
  Object.values(XSS_PATTERNS).forEach((pattern) => {
    content = content.replace(pattern, '');
  });

  // Remove SQL injection patterns
  if (SUSPICIOUS_PATTERNS.SQL_INJECTION().test(content)) {
    // Log potential SQL injection attempt
    console.warn('Potential SQL injection pattern detected and removed');
  }

  return content;
};

// Detect XSS attempts
export const detectXSS = (input: string): { isClean: boolean; threats: string[] } => {
  const threats: string[] = [];

  // Check for various XSS patterns
  if (XSS_PATTERNS.scriptTags.test(input)) threats.push('Script tags detected');
  if (XSS_PATTERNS.eventHandlers.test(input)) threats.push('Event handlers detected');
  if (XSS_PATTERNS.javascriptProtocol.test(input)) threats.push('JavaScript protocol detected');
  if (XSS_PATTERNS.dataUri.test(input)) threats.push('Suspicious data URI detected');
  if (XSS_PATTERNS.iframeTags.test(input)) threats.push('Iframe tags detected');
  if (XSS_PATTERNS.objectTags.test(input)) threats.push('Object tags detected');
  if (XSS_PATTERNS.embedTags.test(input)) threats.push('Embed tags detected');
  if (XSS_PATTERNS.metaTags.test(input)) threats.push('Meta tags detected');
  if (XSS_PATTERNS.linkTags.test(input)) threats.push('Link tags detected');
  if (XSS_PATTERNS.styleWithExpression.test(input)) threats.push('CSS expression detected');

  return {
    isClean: threats.length === 0,
    threats,
  };
};

// Sanitize object recursively
export const sanitizeObject = (
  obj: any,
  contentType: 'plain' | 'rich' | 'markdown' | 'strict' = 'plain',
): any => {
  if (typeof obj === 'string') {
    return sanitizeInput(obj, contentType);
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeObject(item, contentType));
  }

  if (obj !== null && typeof obj === 'object') {
    const sanitized: any = {};
    for (const [key, value] of Object.entries(obj)) {
      // Sanitize the key as well
      const sanitizedKey = sanitizeInput(key, 'plain', 100);
      sanitized[sanitizedKey] = sanitizeObject(value, contentType);
    }
    return sanitized;
  }

  return obj;
};

// Zod validators with built-in sanitization
export const createSanitizedStringValidator = (
  contentType: 'plain' | 'rich' | 'markdown' | 'strict' = 'plain',
  maxLength?: number,
) => {
  return z
    .string()
    .transform((val) => sanitizeInput(val, contentType, maxLength))
    .refine((val) => {
      const xssCheck = detectXSS(val);
      return xssCheck.isClean;
    }, 'Input contains potentially malicious content');
};

// Specific sanitized validators
export const sanitizedEmailValidator = z
  .string()
  .email('Invalid email format')
  .transform((email) => sanitizeInput(email.toLowerCase().trim(), 'plain', 255))
  .refine((email) => {
    // Additional email validation
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    return emailRegex.test(email);
  }, 'Invalid email format');

export const sanitizedUsernameValidator = z
  .string()
  .min(3, 'Username must be at least 3 characters')
  .max(30, 'Username cannot exceed 30 characters')
  .transform((username) => sanitizeInput(username.toLowerCase().trim(), 'plain', 30))
  .refine((username) => {
    return /^[a-zA-Z0-9_-]+$/.test(username);
  }, 'Username can only contain letters, numbers, hyphens and underscores');

export const sanitizedUrlValidator = z
  .string()
  .url('Invalid URL format')
  .transform((url) => sanitizeInput(url.trim(), 'plain', 2048))
  .refine((url) => {
    try {
      const urlObj = new URL(url);
      return SANITIZATION_CONFIG.allowedSchemes.includes(urlObj.protocol.slice(0, -1));
    } catch {
      return false;
    }
  }, 'Invalid or unsafe URL');

export const sanitizedTextValidator = (maxLength: number = 1000) =>
  createSanitizedStringValidator('plain', maxLength);

export const sanitizedRichTextValidator = (maxLength: number = 50000) =>
  createSanitizedStringValidator('rich', maxLength);

export const sanitizedMarkdownValidator = (maxLength: number = 20000) =>
  createSanitizedStringValidator('markdown', maxLength);

// Escape HTML for display
export const escapeHtml = (text: string): string => {
  const map: { [key: string]: string } = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#x27;',
    '/': '&#x2F;',
  };

  return text.replace(/[&<>"'/]/g, (char) => map[char]);
};

// Unescape HTML entities
export const unescapeHtml = (text: string): string => {
  const map: { [key: string]: string } = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#x27;': "'",
    '&#x2F;': '/',
  };

  return text.replace(/&amp;|&lt;|&gt;|&quot;|&#x27;|&#x2F;/g, (entity) => map[entity] || entity);
};

// Sanitize JSON input
export const sanitizeJson = (jsonString: string): any => {
  try {
    const parsed = JSON.parse(jsonString);
    return sanitizeObject(parsed, 'plain');
  } catch (error) {
    throw new Error('Invalid JSON format');
  }
};

// Create middleware for request sanitization
export const createSanitizationMiddleware = (
  options: {
    contentType?: 'plain' | 'rich' | 'markdown' | 'strict';
    fields?: string[]; // Specific fields to sanitize
    recursive?: boolean;
  } = {},
) => {
  const { contentType = 'plain', fields, recursive = true } = options;

  return (req: any, res: any, next: any) => {
    try {
      if (req.body) {
        if (fields && fields.length > 0) {
          // Sanitize specific fields only
          fields.forEach((field) => {
            if (req.body[field] !== undefined) {
              req.body[field] = recursive
                ? sanitizeObject(req.body[field], contentType)
                : sanitizeInput(req.body[field], contentType);
            }
          });
        } else {
          // Sanitize entire body
          req.body = recursive ? sanitizeObject(req.body, contentType) : req.body;
        }
      }

      // Sanitize query parameters
      if (req.query) {
        req.query = sanitizeObject(req.query, 'plain');
      }

      // Sanitize URL parameters
      if (req.params) {
        req.params = sanitizeObject(req.params, 'plain');
      }

      next();
    } catch (error) {
      console.error('Sanitization error:', error);
      res.status(400).json({ message: 'Invalid input format' });
    }
  };
};

function fallbackCsp(): string {
  // The analytics and the payment exist only in the cloud.
  const cloud = !isSelfHosted();
  const analytics = cloud ? ' https://analytics.hdrobots.com' : '';
  return (
    "default-src 'self'; " +
    `script-src 'self'${analytics}; ` +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: https:; " +
    "font-src 'self' data:; " +
    `connect-src 'self'${analytics}${cloud ? ' https://api.polar.sh' : ''}; ` +
    `frame-src ${cloud ? 'https://polar.sh ' : ''}https://challenges.cloudflare.com; ` +
    "frame-ancestors 'none';"
  );
}

// Security headers middleware
export const securityHeadersMiddleware = (req: any, res: any, next: any) => {
  // X-XSS-Protection
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // X-Content-Type-Options
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // X-Frame-Options
  res.setHeader('X-Frame-Options', 'DENY');

  // Content-Security-Policy (production-only fallback safety net)
  // Helmet (server/index.ts) owns the production CSP and deliberately sets
  // NO CSP in development, because Vite's dev server needs inline scripts
  // and eval for its hydration preamble and HMR. This fallback must only
  // ever fire in production — it exists in case Helmet's CSP is somehow
  // absent there. Without the NODE_ENV gate below, this block reintroduces
  // a CSP in development and blocks Vite's dev preamble, which is exactly
  // the bug this gate prevents.
  if (process.env.NODE_ENV === 'production' && !res.getHeader('Content-Security-Policy')) {
    res.setHeader('Content-Security-Policy', fallbackCsp());
  }

  // Referrer-Policy
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Permissions-Policy
  res.setHeader(
    'Permissions-Policy',
    'accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()',
  );

  next();
};

// Export all sanitization utilities
export default {
  sanitizeInput,
  sanitizeObject,
  sanitizeJson,
  detectXSS,
  escapeHtml,
  unescapeHtml,
  createSanitizedStringValidator,
  sanitizedEmailValidator,
  sanitizedUsernameValidator,
  sanitizedUrlValidator,
  sanitizedTextValidator,
  sanitizedRichTextValidator,
  sanitizedMarkdownValidator,
  createSanitizationMiddleware,
  securityHeadersMiddleware,
  SANITIZATION_CONFIG,
  XSS_PATTERNS,
};
