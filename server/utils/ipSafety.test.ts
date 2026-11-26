import { describe, it, expect, vi } from 'vitest';
import { isPrivateIP, resolveSafeIps } from './ipSafety';

describe('isPrivateIP', () => {
  it.each([
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['::ffff:10.0.0.1', 'IPv4-mapped private'],
    ['::ffff:169.254.169.254', 'IPv4-mapped metadata'],
    ['64:ff9b::7f00:1', 'rfc6052 NAT64 of 127.0.0.1'],
    ['2002:7f00:1::', '6to4 of 127.0.0.1'],
    ['2001::1', 'teredo'],
    ['100::1', 'discard'],
    ['100.64.0.1', 'IPv4 carrier-grade NAT'],
    ['100.127.255.254', 'IPv4 carrier-grade NAT, top of range'],
    ['169.254.170.2', 'IPv4 link-local, the ECS task metadata address'],
  ])('treats %s (%s) as unsafe', (ip) => {
    expect(isPrivateIP(ip)).toBe(true);
  });

  it.each([['8.8.8.8'], ['2606:4700:4700::1111'], ['::ffff:8.8.8.8'], ['100.128.0.1']])(
    'treats the public address %s as safe',
    (ip) => {
      expect(isPrivateIP(ip)).toBe(false);
    },
  );
});

describe('resolveSafeIps', () => {
  // URL.hostname keeps the brackets of an IPv6 literal. Read as a hostname,
  // '[fe80::1]' skipped the private-range check and was refused only because
  // its DNS lookup failed, and every public IPv6 literal was refused too.
  it('refuses a bracketed private IPv6 literal by its range, not by DNS', async () => {
    const result = await resolveSafeIps(new URL('http://[fe80::1]/').hostname);
    expect(result).toMatchObject({ safe: false, reason: expect.stringContaining('private range') });
  });

  it('accepts a bracketed public IPv6 literal without DNS', async () => {
    const result = await resolveSafeIps(new URL('http://[2606:4700:4700::1111]/').hostname);
    expect(result).toEqual({ safe: true, ips: [{ address: '2606:4700:4700::1111', family: 6 }] });
  });

  it('refuses an IPv4-mapped loopback literal', async () => {
    const result = await resolveSafeIps('::ffff:127.0.0.1');
    expect(result.safe).toBe(false);
  });

  it('refuses a hostname with an IPv4-mapped loopback AAAA record', async () => {
    const dns = (await import('dns/promises')).default;
    const r4 = vi.spyOn(dns, 'resolve4').mockResolvedValue(['8.8.8.8']);
    const r6 = vi.spyOn(dns, 'resolve6').mockResolvedValue(['::ffff:127.0.0.1']);
    try {
      const result = await resolveSafeIps('attacker.example');
      expect(result.safe).toBe(false);
    } finally {
      r4.mockRestore();
      r6.mockRestore();
    }
  });
});
