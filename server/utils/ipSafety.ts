/**
 * ipSafety.ts
 *
 * Single source of truth for "is this hostname/IP safe to connect to" —
 * used by both urlSecurity.ts (request-time policy validation, e.g. the
 * /api/reports intake check) and fetchWithTimeout.ts (connection-time IP
 * pinning for the crawler). Previously these two layers had independent,
 * drifted implementations; keeping the private-IP logic here means they
 * can't diverge again.
 *
 * resolveSafeIps() does the DNS resolution ONCE and returns the resolved
 * IPs to the caller so they can pin the actual socket connection to one of
 * them. That closes the classic "validate the hostname, then let the HTTP
 * client re-resolve DNS to connect" TOCTOU gap (DNS rebinding): a
 * malicious authoritative server can't return a public IP for our
 * validation lookup and a private IP for the client's connection lookup
 * if there's only one lookup and we connect to exactly what we checked.
 */
import dns from 'dns/promises';
import net from 'net';
import ipaddr from 'ipaddr.js';

// Cloud metadata endpoints and loopback hostnames that should never be reachable,
// regardless of what they resolve to.
export const BLOCKED_HOSTNAMES = new Set([
  '169.254.169.254', // AWS/GCP/Azure metadata (link-local)
  'metadata.google.internal',
  'metadata.azure.com',
  'localhost',
  '127.0.0.1',
  '::1',
  '0.0.0.0',
]);

export interface ResolvedIp {
  address: string;
  family: 4 | 6;
}

export interface HostnameSafetyResult {
  safe: boolean;
  reason?: string;
  ips?: ResolvedIp[];
}

/** Check if an IP is in a private/reserved/loopback/link-local range (IPv4 or IPv6). */
export function isPrivateIP(ip: string): boolean {
  try {
    let addr: ipaddr.IPv4 | ipaddr.IPv6;

    if (net.isIPv4(ip)) {
      addr = ipaddr.IPv4.parse(ip);
    } else if (net.isIPv6(ip)) {
      addr = ipaddr.IPv6.parse(ip);
    } else {
      try {
        addr = ipaddr.IPv4.parse(ip);
      } catch {
        addr = ipaddr.IPv6.parse(ip);
      }
    }

    if (addr.kind() === 'ipv4') {
      const v4 = addr as ipaddr.IPv4;
      const range = v4.range();

      if (
        range === 'private' ||
        range === 'loopback' ||
        range === 'linkLocal' ||
        range === 'reserved' ||
        range === 'broadcast' ||
        range === 'multicast' ||
        range === 'unspecified'
      ) {
        return true;
      }

      // Belt-and-suspenders explicit ranges in case ipaddr.js classification changes.
      return (
        v4.match(ipaddr.IPv4.parse('10.0.0.0'), 8) ||
        v4.match(ipaddr.IPv4.parse('172.16.0.0'), 12) ||
        v4.match(ipaddr.IPv4.parse('192.168.0.0'), 16) ||
        v4.match(ipaddr.IPv4.parse('127.0.0.0'), 8) ||
        v4.match(ipaddr.IPv4.parse('169.254.0.0'), 16) ||
        v4.match(ipaddr.IPv4.parse('0.0.0.0'), 8)
      );
    }

    if (addr.kind() === 'ipv6') {
      const range = (addr as ipaddr.IPv6).range();
      return (
        range === 'loopback' ||
        range === 'linkLocal' ||
        range === 'uniqueLocal' ||
        range === 'multicast' ||
        range === 'reserved' ||
        range === 'unspecified'
      );
    }

    return false;
  } catch (error) {
    // Malformed IP — don't silently allow it, let the caller's other checks handle it.
    console.warn(`[ipSafety] Failed to parse IP address: ${ip}`, error);
    return false;
  }
}

/**
 * Resolve a hostname to its candidate IPs and verify EVERY one is safe.
 * Fails CLOSED: resolution errors, empty results, or any private/reserved
 * IP among the results all count as unsafe.
 */
export async function resolveSafeIps(hostname: string): Promise<HostnameSafetyResult> {
  const lower = hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(lower)) {
    return { safe: false, reason: `Hostname '${hostname}' is blocked` };
  }

  if (net.isIP(hostname)) {
    if (isPrivateIP(hostname)) {
      return { safe: false, reason: `IP address '${hostname}' is in a private range` };
    }
    const family = net.isIPv4(hostname) ? 4 : 6;
    return { safe: true, ips: [{ address: hostname, family }] };
  }

  let v4: string[] = [];
  let v6: string[] = [];
  try {
    [v4, v6] = await Promise.all([
      dns.resolve4(hostname).catch(() => []),
      dns.resolve6(hostname).catch(() => []),
    ]);
  } catch {
    return { safe: false, reason: `DNS resolution failed for '${hostname}'` };
  }

  const all: ResolvedIp[] = [
    ...v4.map((address) => ({ address, family: 4 as const })),
    ...v6.map((address) => ({ address, family: 6 as const })),
  ];

  if (all.length === 0) {
    return { safe: false, reason: `Could not resolve hostname '${hostname}'` };
  }

  for (const { address } of all) {
    if (isPrivateIP(address)) {
      return { safe: false, reason: `Hostname '${hostname}' resolves to private IP '${address}'` };
    }
  }

  return { safe: true, ips: all };
}
