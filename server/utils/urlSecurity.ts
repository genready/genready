import { URL } from 'url';
import { resolveSafeIps } from './ipSafety';

// Blocked protocols for security
const BLOCKED_PROTOCOLS = [
  'file:',
  'ftp:',
  'gopher:',
  'telnet:',
  'dict:',
  'ldap:',
  'jar:',
  'data:',
];

// Maximum URL length (prevents memory exhaustion)
const MAX_URL_LENGTH = 2048;

// URL validation result interface
export interface URLValidationResult {
  isValid: boolean;
  error?: string;
  sanitizedUrl?: string;
  warnings?: string[];
}

// Private-IP classification and hostname → IP resolution now live in
// ipSafety.ts, shared with fetchWithTimeout.ts so the two layers can't
// drift out of sync (see ipSafety.ts header comment for the rationale).

// Main URL validation function
export async function validateURL(urlString: string): Promise<URLValidationResult> {
  const warnings: string[] = [];

  try {
    // Check URL length
    if (urlString.length > MAX_URL_LENGTH) {
      return {
        isValid: false,
        error: `URL exceeds maximum length of ${MAX_URL_LENGTH} characters`,
      };
    }

    // Trim and normalize the URL
    urlString = urlString.trim();

    // Parse URL
    let urlObj: URL;
    try {
      urlObj = new URL(urlString);
    } catch (error) {
      return {
        isValid: false,
        error: 'Invalid URL format',
      };
    }

    // Check protocol
    if (BLOCKED_PROTOCOLS.includes(urlObj.protocol)) {
      return {
        isValid: false,
        error: `Protocol '${urlObj.protocol}' is not allowed. Only HTTP and HTTPS are permitted`,
      };
    }

    // Ensure it's HTTP or HTTPS
    if (!['http:', 'https:'].includes(urlObj.protocol)) {
      return {
        isValid: false,
        error: `Protocol must be HTTP or HTTPS, got '${urlObj.protocol}'`,
      };
    }

    // Prefer HTTPS
    if (urlObj.protocol === 'http:') {
      warnings.push('Consider using HTTPS for better security');
    }

    // Check port restrictions
    const port = urlObj.port;
    if (port) {
      const portNum = parseInt(port);
      // Block common internal service ports
      const blockedPorts = [22, 23, 135, 139, 445, 3389, 5432, 3306, 27017, 6379, 9200, 5984];
      if (blockedPorts.includes(portNum)) {
        return {
          isValid: false,
          error: `Port ${port} is not allowed (internal service port)`,
        };
      }

      // Warn about non-standard ports
      if (portNum !== 80 && portNum !== 443 && portNum !== 8080 && portNum !== 8443) {
        warnings.push(`Non-standard port ${port} detected`);
      }
    }

    // Check hostname safety (including DNS resolution)
    const { safe, reason } = await resolveSafeIps(urlObj.hostname);
    if (!safe) {
      return {
        isValid: false,
        error: reason || 'Hostname validation failed',
      };
    }

    // Check for suspicious patterns in the URL
    const suspiciousPatterns = [
      /\.\./, // Directory traversal
      /%2e%2e/i, // Encoded directory traversal
      /@/, // Username in URL (can be used for phishing)
      /\\\\/, // Backslashes (Windows path traversal)
      /%00/i, // Null byte
      /%0d|%0a/i, // Encoded newlines (header injection)
    ];

    for (const pattern of suspiciousPatterns) {
      if (pattern.test(urlString)) {
        return {
          isValid: false,
          error: 'URL contains suspicious patterns',
        };
      }
    }

    // Check for excessively long paths or query strings
    if (urlObj.pathname.length > 500) {
      warnings.push('URL path is unusually long');
    }
    if (urlObj.search.length > 1000) {
      warnings.push('URL query string is unusually long');
    }

    // Sanitize the URL by reconstructing it. The fragment is deliberately
    // dropped: it is a client-side-only construct that no HTTP client ever
    // sends, so keeping it here would misrepresent what gets fetched and
    // would fragment cache/unlock keys for otherwise-identical pages.
    const sanitizedUrl = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname}${urlObj.search}`;

    return {
      isValid: true,
      sanitizedUrl,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  } catch (error) {
    console.error('URL validation error:', error);
    return {
      isValid: false,
      error: 'An error occurred during URL validation',
    };
  }
}

// Security logging function
export function logSuspiciousURL(
  url: string,
  reason: string,
  userContext?: { userId?: string; ip?: string },
): void {
  const timestamp = new Date().toISOString();
  const logEntry = {
    timestamp,
    url,
    reason,
    userId: userContext?.userId || 'anonymous',
    ip: userContext?.ip || 'unknown',
    action: 'blocked',
  };

  // Log to console in development, could be sent to logging service in production
  console.warn('🚨 Suspicious URL blocked:', JSON.stringify(logEntry, null, 2));
}
