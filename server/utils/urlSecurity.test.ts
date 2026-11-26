import { describe, test, expect, vi } from 'vitest';

// Real DNS made these tests depend on the network and on what example.com
// and google.com resolve to today. A name outside this table does not
// resolve, as a name that does not exist.
vi.mock('dns/promises', () => {
  const table: Record<string, string[]> = {
    'example.com': ['93.184.215.14'],
    'google.com': ['142.250.74.46'],
    'www.google.com': ['142.250.74.36'],
  };
  const notFound = (host: string) =>
    Object.assign(new Error(`queryA ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
  const resolve4 = vi.fn(async (host: string) => {
    if (table[host]) return table[host];
    throw notFound(host);
  });
  const resolve6 = vi.fn(async (host: string) => {
    throw notFound(host);
  });
  return { default: { resolve4, resolve6 }, resolve4, resolve6 };
});
import { validateURL, logSuspiciousURL } from './urlSecurity';

describe('URL Security Validation', () => {
  // Test cases for various attack vectors
  const ssrfTestCases = [
    // Local IPs
    { url: 'http://localhost/admin', shouldPass: false, description: 'localhost' },
    { url: 'http://127.0.0.1/secret', shouldPass: false, description: 'loopback IP' },
    { url: 'https://127.0.0.1:8080', shouldPass: false, description: 'loopback with port' },

    // Private IP ranges
    { url: 'http://192.168.1.1', shouldPass: false, description: 'Class C private' },
    { url: 'http://10.0.0.1', shouldPass: false, description: 'Class A private' },
    { url: 'http://172.16.0.1', shouldPass: false, description: 'Class B private' },
    { url: 'http://172.31.255.255', shouldPass: false, description: 'Class B private boundary' },

    // Cloud metadata endpoints
    {
      url: 'http://169.254.169.254/latest/meta-data/',
      shouldPass: false,
      description: 'AWS metadata',
    },
    { url: 'http://metadata.google.internal', shouldPass: false, description: 'GCP metadata' },
    { url: 'http://metadata.azure.com', shouldPass: false, description: 'Azure metadata' },

    // Link-local addresses
    { url: 'http://169.254.0.1', shouldPass: false, description: 'Link-local' },

    // IPv6 localhost and loopback
    { url: 'http://[::1]/', shouldPass: false, description: 'IPv6 localhost' },
    {
      url: 'http://[::ffff:127.0.0.1]/',
      shouldPass: false,
      description: 'IPv4-mapped IPv6 localhost',
    },

    // IPv6 private ranges
    {
      url: 'http://[::ffff:192.168.1.1]/',
      shouldPass: false,
      description: 'IPv4-mapped private Class C',
    },
    {
      url: 'http://[::ffff:10.0.0.1]/',
      shouldPass: false,
      description: 'IPv4-mapped private Class A',
    },
    {
      url: 'http://[::ffff:172.16.0.1]/',
      shouldPass: false,
      description: 'IPv4-mapped private Class B',
    },
    {
      url: 'http://[::ffff:169.254.169.254]/',
      shouldPass: false,
      description: 'IPv4-mapped AWS metadata',
    },
    {
      url: 'http://[::ffff:c0a8:0101]/',
      shouldPass: false,
      description: 'IPv4-mapped hex notation',
    },

    // IPv6 link-local addresses
    { url: 'http://[fe80::1]/', shouldPass: false, description: 'IPv6 link-local' },
    {
      url: 'http://[fe80::217:f2ff:fe07:ed62]/',
      shouldPass: false,
      description: 'IPv6 link-local with interface',
    },
    { url: 'http://[feb0::1]/', shouldPass: false, description: 'IPv6 link-local range' },
    {
      url: 'http://[febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff]/',
      shouldPass: false,
      description: 'IPv6 link-local boundary',
    },

    // IPv6 Unique Local Addresses (ULA)
    { url: 'http://[fc00::1]/', shouldPass: false, description: 'IPv6 ULA fc00' },
    { url: 'http://[fd00::1]/', shouldPass: false, description: 'IPv6 ULA fd00' },
    {
      url: 'http://[fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]/',
      shouldPass: false,
      description: 'IPv6 ULA boundary',
    },

    // IPv6 multicast
    { url: 'http://[ff00::1]/', shouldPass: false, description: 'IPv6 multicast' },
    { url: 'http://[ff02::1]/', shouldPass: false, description: 'IPv6 all-nodes multicast' },
    { url: 'http://[ff05::2]/', shouldPass: false, description: 'IPv6 site-local multicast' },

    // IPv6 documentation prefix
    { url: 'http://[2001:db8::1]/', shouldPass: false, description: 'IPv6 documentation' },
    {
      url: 'http://[2001:0db8::1]/',
      shouldPass: false,
      description: 'IPv6 documentation expanded',
    },

    // IPv6 discard prefix
    { url: 'http://[100::1]/', shouldPass: false, description: 'IPv6 discard prefix' },

    // Protocol-based attacks
    { url: 'file:///etc/passwd', shouldPass: false, description: 'File protocol' },
    { url: 'ftp://example.com', shouldPass: false, description: 'FTP protocol' },
    { url: 'gopher://example.com', shouldPass: false, description: 'Gopher protocol' },
    { url: 'data:text/html,<script>alert(1)</script>', shouldPass: false, description: 'Data URL' },
    { url: 'jar:http://example.com!/file.txt', shouldPass: false, description: 'JAR protocol' },
    { url: 'dict://example.com', shouldPass: false, description: 'Dict protocol' },

    // URL manipulation attacks
    { url: 'http://example.com@127.0.0.1', shouldPass: false, description: 'Username trick' },
    {
      url: 'http://google.com#@evil.com/',
      shouldPass: false,
      description: 'Fragment with @ (blocked by suspicious-pattern check)',
    },
    {
      url: 'http://example.com/../../../etc/passwd',
      shouldPass: false,
      description: 'Path traversal',
    },
    {
      url: 'http://example.com/%2e%2e/%2e%2e/',
      shouldPass: false,
      description: 'Encoded path traversal',
    },
    {
      url: 'http://example.com%00.evil.com',
      shouldPass: false,
      description: 'Null byte injection',
    },
    {
      url: 'http://example.com\\\\evil.com',
      shouldPass: false,
      description: 'Backslash confusion',
    },

    // Suspicious ports
    { url: 'http://example.com:22', shouldPass: false, description: 'SSH port' },
    { url: 'http://example.com:3306', shouldPass: false, description: 'MySQL port' },
    { url: 'http://example.com:5432', shouldPass: false, description: 'PostgreSQL port' },
    { url: 'http://example.com:6379', shouldPass: false, description: 'Redis port' },
    { url: 'http://example.com:27017', shouldPass: false, description: 'MongoDB port' },

    // Valid URLs
    { url: 'https://www.google.com', shouldPass: true, description: 'Valid HTTPS URL' },
    {
      url: 'https://example.com/path?query=value',
      shouldPass: true,
      description: 'URL with path and query',
    },
    { url: 'http://example.com', shouldPass: true, description: 'Valid HTTP URL (with warning)' },
    {
      url: 'https://example.com:8443/v1/resource',
      shouldPass: true,
      description: 'Valid with custom port',
    },

    // Length limits
    {
      url: 'https://example.com/' + 'a'.repeat(2040),
      shouldPass: false,
      description: 'URL too long',
    },
    {
      url: 'https://example.com/' + 'a'.repeat(500),
      shouldPass: true,
      description: 'Long but valid URL',
    },
  ];

  describe('SSRF attack vector matrix', () => {
    test.each(ssrfTestCases)('$description', async ({ url, shouldPass }) => {
      const result = await validateURL(url);
      if (shouldPass) {
        expect(result.isValid).toBe(true);
      } else {
        expect(result.isValid).toBe(false);
        expect(result.error).toBeDefined();
      }
    });
  });

  describe('Asynchronous validation with DNS resolution', () => {
    // Skip DNS tests in test environment as they require network access
    test('validates google.com', async () => {
      const result = await validateURL('https://www.google.com');
      expect(result.isValid).toBe(true);
    });

    test('blocks localhost even with DNS resolution', async () => {
      const result = await validateURL('http://localhost');
      expect(result.isValid).toBe(false);
    });
  });

  describe('URL sanitization', () => {
    test('preserves valid URL structure', async () => {
      const url = 'https://example.com/path?query=value';
      const result = await validateURL(url);
      expect(result.sanitizedUrl).toBe(url);
    });

    test('drops the fragment: it is never sent in an HTTP request', async () => {
      // A fragment is a client-side-only construct - no HTTP client transmits
      // it. Keeping it in the canonical URL misrepresents what was fetched
      // and fragments the cache/unlock keys for otherwise-identical pages.
      const result = await validateURL('https://example.com/path?query=value#fragment');
      expect(result.sanitizedUrl).toBe('https://example.com/path?query=value');
    });

    test('trims whitespace', async () => {
      const result = await validateURL('  https://example.com  ');
      expect(result.sanitizedUrl).toBe('https://example.com/');
    });
  });

  describe('Security logging', () => {
    test('logs suspicious URLs with context', () => {
      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      logSuspiciousURL('http://127.0.0.1/admin', 'Private IP detected', {
        userId: 'user123',
        ip: '203.0.113.0',
      });

      expect(consoleSpy).toHaveBeenCalled();
      const logCall = consoleSpy.mock.calls[0][1];
      expect(logCall).toContain('127.0.0.1');
      expect(logCall).toContain('user123');
      expect(logCall).toContain('203.0.113.0');

      consoleSpy.mockRestore();
    });
  });

  describe('Warning scenarios', () => {
    test('warns about HTTP but allows it', async () => {
      const result = await validateURL('http://example.com');
      expect(result.isValid).toBe(true);
      expect(result.warnings).toContain('Consider using HTTPS for better security');
    });

    test('detects non-standard ports', async () => {
      const result = await validateURL('https://example.com:8888');
      expect(result.isValid).toBe(true);
      expect(result.warnings).toBeDefined();
      expect(result.warnings).toContain('Non-standard port 8888 detected');
    });
  });

  describe('Edge cases', () => {
    test('handles empty URL', async () => {
      const result = await validateURL('');
      expect(result.isValid).toBe(false);
    });

    test('handles malformed URLs', async () => {
      const result = await validateURL('not-a-url');
      expect(result.isValid).toBe(false);
    });

    test('handles URLs with authentication (blocks)', async () => {
      const result = await validateURL('http://user:pass@example.com');
      expect(result.isValid).toBe(false);
    });

    test('handles URL with encoded characters', async () => {
      const result = await validateURL('https://example.com/search?q=hello%20world');
      expect(result.isValid).toBe(true);
    });

    test('blocks header injection attempts', async () => {
      const result = await validateURL('https://example.com/%0d%0aSet-Cookie:%20evil=true');
      expect(result.isValid).toBe(false);
    });
  });
});

// Manual testing script
export async function runManualTests() {
  console.log('🔒 Running URL Security Tests...\n');

  const testUrls = [
    'http://localhost/admin',
    'http://192.168.1.1',
    'http://169.254.169.254',
    'file:///etc/passwd',
    'https://www.google.com',
    'http://example.com',
    'https://example.com:8443/api',
  ];

  for (const url of testUrls) {
    const result = await validateURL(url);
    console.log(`Testing: ${url}`);
    console.log(`  Valid: ${result.isValid}`);
    if (result.error) console.log(`  Error: ${result.error}`);
    if (result.warnings) console.log(`  Warnings: ${result.warnings.join(', ')}`);
    console.log('');
  }
}

// Uncomment to run manual tests
// runManualTests().catch(console.error);
