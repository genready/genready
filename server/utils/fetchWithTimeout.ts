import dns from 'dns/promises';
import net from 'net';

const BLOCKED_HOSTS = [
  'localhost',
  '127.0.0.1',
  '::1',
  '0.0.0.0',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.azure.com',
];

function isPrivateIPv4(ip: string): boolean {
  if (!net.isIPv4(ip)) return false;
  
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4) return false;
  
  const [a, b, c, d] = parts;
  
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 0) return true;
  
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  if (!net.isIPv6(ip)) return false;
  
  const normalized = ip.toLowerCase();
  
  if (normalized === '::1') return true;
  if (normalized === '::') return true;
  if (normalized.startsWith('fe80:')) return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  
  return false;
}

async function isUrlSafe(url: string): Promise<{ safe: boolean; reason?: string }> {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    
    if (BLOCKED_HOSTS.includes(hostname)) {
      return { safe: false, reason: `Blocked host: ${hostname}` };
    }
    
    if (net.isIP(hostname)) {
      if (isPrivateIPv4(hostname) || isPrivateIPv6(hostname)) {
        return { safe: false, reason: `Private/local IP address: ${hostname}` };
      }
      return { safe: true };
    }
    
    try {
      const addresses = await dns.resolve(hostname);
      for (const addr of addresses) {
        if (isPrivateIPv4(addr)) {
          return { safe: false, reason: `Hostname resolves to private IP: ${addr}` };
        }
      }
    } catch {
    }
    
    try {
      const addresses = await dns.resolve6(hostname);
      for (const addr of addresses) {
        if (isPrivateIPv6(addr)) {
          return { safe: false, reason: `Hostname resolves to private IPv6: ${addr}` };
        }
      }
    } catch {
    }
    
    return { safe: true };
  } catch (error) {
    return { safe: false, reason: `Invalid URL: ${url}` };
  }
}

export class UnsafeRedirectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRedirectError';
  }
}

/**
 * Fetch with timeout using AbortController
 * Modern fetch API doesn't support timeout option directly,
 * so we use AbortController to implement timeouts properly.
 * Also validates redirect targets to prevent SSRF attacks.
 */
export async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 10000,
  maxRedirects: number = 5
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const initialCheck = await isUrlSafe(url);
    if (!initialCheck.safe) {
      throw new UnsafeRedirectError(`Unsafe URL: ${initialCheck.reason}`);
    }
    
    let currentUrl = url;
    let redirectCount = 0;
    
    while (redirectCount <= maxRedirects) {
      const response = await fetch(currentUrl, {
        ...options,
        signal: controller.signal,
        redirect: 'manual',
      });
      
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error('Redirect response missing location header');
        }
        
        const redirectUrl = new URL(location, currentUrl).toString();
        
        const redirectCheck = await isUrlSafe(redirectUrl);
        if (!redirectCheck.safe) {
          throw new UnsafeRedirectError(
            `This website redirects to an unsafe location (${redirectCheck.reason}). The website may have a configuration issue or could be attempting to redirect to a private network.`
          );
        }
        
        currentUrl = redirectUrl;
        redirectCount++;
        
        if (redirectCount > maxRedirects) {
          throw new Error(`Too many redirects (max: ${maxRedirects})`);
        }
        
        continue;
      }
      
      clearTimeout(timeoutId);
      return response;
    }
    
    throw new Error('Redirect loop detected');
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Request timeout after ${timeoutMs}ms`);
    }
    throw error;
  }
}
