import { URL } from 'url';
import dns from 'dns/promises';
import net from 'net';
import ipaddr from 'ipaddr.js';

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

// URL validation result interface
export interface URLValidationResult {
  isValid: boolean;
  error?: string;
  sanitizedUrl?: string;
  warnings?: string[];
}

// Check if IP is in private range using ipaddr.js (IPv4 or IPv6)
function isPrivateIP(ip: string): boolean {
  try {
    // Determine if IPv4 or IPv6 and parse accordingly
    let addr: ipaddr.IPv4 | ipaddr.IPv6;
    
    if (net.isIPv4(ip)) {
      addr = ipaddr.IPv4.parse(ip);
    } else if (net.isIPv6(ip)) {
      addr = ipaddr.IPv6.parse(ip);
    } else {
      // Try parsing as either
      try {
        addr = ipaddr.IPv4.parse(ip);
      } catch {
        addr = ipaddr.IPv6.parse(ip);
      }
    }
    
    if (addr.kind() === 'ipv4') {
      // Check IPv4 ranges
      const range = (addr as ipaddr.IPv4).range();
      
      // Only block known private/dangerous ranges
      if (range === 'private' ||
          range === 'loopback' ||
          range === 'linkLocal' ||
          range === 'reserved' ||
          range === 'broadcast' ||
          range === 'multicast' ||
          range === 'unspecified') {
        return true;
      }
      
      // Additional check for specific private ranges that ipaddr.js might miss
      return (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse('10.0.0.0'), 8) ||     // 10.0.0.0/8
             (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse('172.16.0.0'), 12) ||   // 172.16.0.0/12
             (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse('192.168.0.0'), 16) ||  // 192.168.0.0/16
             (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse('127.0.0.0'), 8) ||     // 127.0.0.0/8 (loopback)
             (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse('169.254.0.0'), 16) ||  // 169.254.0.0/16 (link-local)
             (addr as ipaddr.IPv4).match(ipaddr.IPv4.parse('0.0.0.0'), 8);         // 0.0.0.0/8 (reserved)
    } else if (addr.kind() === 'ipv6') {
      // Check IPv6 ranges
      const range = (addr as ipaddr.IPv6).range();
      
      // Only block known private/dangerous ranges
      return range === 'loopback' ||
             range === 'linkLocal' ||
             range === 'uniqueLocal' ||
             range === 'multicast' ||
             range === 'reserved' ||
             range === 'unspecified';
    }
    
    // If we can't determine the kind, allow it (public IP by default)
    return false;
  } catch (error) {
    // If parsing fails, it might be a malformed IP
    // But don't block - let other validation handle it
    console.warn(`Failed to parse IP address: ${ip}`, error);
    return false;
  }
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