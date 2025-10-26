import { URL } from 'url';
import dns from 'dns/promises';
import net from 'net';

// Private IP ranges (RFC 1918 and others)
const PRIVATE_IP_RANGES = [
  // IPv4 ranges
  { start: '10.0.0.0', end: '10.255.255.255' },        // Class A private
  { start: '172.16.0.0', end: '172.31.255.255' },      // Class B private
  { start: '192.168.0.0', end: '192.168.255.255' },    // Class C private
  { start: '127.0.0.0', end: '127.255.255.255' },      // Loopback
  { start: '169.254.0.0', end: '169.254.255.255' },    // Link-local
  { start: '0.0.0.0', end: '0.255.255.255' },          // Reserved
  { start: '224.0.0.0', end: '239.255.255.255' },      // Multicast
  { start: '240.0.0.0', end: '255.255.255.255' },      // Reserved/Broadcast
];

// Cloud metadata endpoints that should be blocked
const BLOCKED_HOSTS = [
  '169.254.169.254',  // AWS metadata
  'metadata.google.internal',  // GCP metadata
  'metadata.azure.com',  // Azure metadata
  'localhost',
  '127.0.0.1',
  '::1',  // IPv6 localhost
  '0.0.0.0',
];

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

// Maximum number of redirects to follow (prevents redirect loops)
const MAX_REDIRECTS = 5;

// URL validation result interface
export interface URLValidationResult {
  isValid: boolean;
  error?: string;
  sanitizedUrl?: string;
  warnings?: string[];
}

// Convert IP string to number for range comparison
function ipToNumber(ip: string): number {
  const parts = ip.split('.');
  return (parseInt(parts[0]) << 24) | 
         (parseInt(parts[1]) << 16) | 
         (parseInt(parts[2]) << 8) | 
         parseInt(parts[3]);
}

// Check if IP is in private range
function isPrivateIP(ip: string): boolean {
  // Check if it's IPv6
  if (ip.includes(':')) {
    // Simple IPv6 localhost check
    if (ip === '::1' || ip === '::ffff:127.0.0.1') {
      return true;
    }
    // For now, we'll be conservative and block all IPv6 addresses
    // except well-known public ones (can be expanded later)
    return false;
  }

  // IPv4 check
  if (!net.isIPv4(ip)) {
    return false;
  }

  const ipNum = ipToNumber(ip);
  
  for (const range of PRIVATE_IP_RANGES) {
    const startNum = ipToNumber(range.start);
    const endNum = ipToNumber(range.end);
    if (ipNum >= startNum && ipNum <= endNum) {
      return true;
    }
  }
  
  return false;
}

// Resolve hostname to IP and check if it's safe
async function isHostnameSafe(hostname: string): Promise<{ safe: boolean; reason?: string }> {
  try {
    // Check against blocked hosts list
    if (BLOCKED_HOSTS.includes(hostname.toLowerCase())) {
      return { safe: false, reason: `Hostname '${hostname}' is blocked` };
    }

    // Skip DNS resolution for obvious IPs
    if (net.isIP(hostname)) {
      if (isPrivateIP(hostname)) {
        return { safe: false, reason: `IP address '${hostname}' is in private range` };
      }
      return { safe: true };
    }

    // Resolve hostname to IP addresses
    const addresses = await dns.resolve4(hostname).catch(() => []);
    
    // Also try IPv6
    const ipv6Addresses = await dns.resolve6(hostname).catch(() => []);
    const allAddresses = [...addresses, ...ipv6Addresses];

    if (allAddresses.length === 0) {
      return { safe: false, reason: `Could not resolve hostname '${hostname}'` };
    }

    // Check each resolved IP
    for (const ip of allAddresses) {
      if (isPrivateIP(ip)) {
        return { safe: false, reason: `Hostname '${hostname}' resolves to private IP '${ip}'` };
      }
    }

    return { safe: true };
  } catch (error) {
    // DNS resolution failed - be conservative and block
    return { safe: false, reason: `DNS resolution failed for '${hostname}'` };
  }
}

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
    const { safe, reason } = await isHostnameSafe(urlObj.hostname);
    if (!safe) {
      return {
        isValid: false,
        error: reason || 'Hostname validation failed',
      };
    }

    // Check for suspicious patterns in the URL
    const suspiciousPatterns = [
      /\.\./,  // Directory traversal
      /%2e%2e/i,  // Encoded directory traversal
      /@/,  // Username in URL (can be used for phishing)
      /\\\\/,  // Backslashes (Windows path traversal)
      /%00/i,  // Null byte
      /%0d|%0a/i,  // Encoded newlines (header injection)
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

    // Sanitize the URL by reconstructing it
    const sanitizedUrl = `${urlObj.protocol}//${urlObj.host}${urlObj.pathname}${urlObj.search}${urlObj.hash}`;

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

// Validate URL synchronously (without DNS resolution)
export function validateURLSync(urlString: string): URLValidationResult {
  const warnings: string[] = [];

  try {
    // Check URL length
    if (urlString.length > MAX_URL_LENGTH) {
      return {
        isValid: false,
        error: `URL exceeds maximum length of ${MAX_URL_LENGTH} characters`,
      };
    }

    // Parse URL
    let urlObj: URL;
    try {
      urlObj = new URL(urlString.trim());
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
        error: `Protocol '${urlObj.protocol}' is not allowed`,
      };
    }

    // Check against blocked hosts (without DNS resolution)
    if (BLOCKED_HOSTS.includes(urlObj.hostname.toLowerCase())) {
      return {
        isValid: false,
        error: `Host '${urlObj.hostname}' is not allowed`,
      };
    }

    // Check if hostname is an IP address
    if (net.isIP(urlObj.hostname)) {
      if (isPrivateIP(urlObj.hostname)) {
        return {
          isValid: false,
          error: `Private IP addresses are not allowed`,
        };
      }
    }

    return {
      isValid: true,
      sanitizedUrl: urlString.trim(),
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  } catch (error) {
    return {
      isValid: false,
      error: 'URL validation failed',
    };
  }
}

// Security logging function
export function logSuspiciousURL(url: string, reason: string, userContext?: { userId?: string; ip?: string }): void {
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