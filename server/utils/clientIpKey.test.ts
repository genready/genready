import { describe, it, expect, vi } from 'vitest';
import type { Request } from 'express';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../db', () => ({ db: {}, pool: {} }));

const { getClientIpKey } = await import('./clientIpKey');

const req = (ip: string) => ({ ip }) as unknown as Request;

// Security audit run-3: the server has a global IPv6 /64, and one host gets a
// whole /64. Limits keyed by the full address gave each of its 2^64
// addresses its own budget.
describe('getClientIpKey', () => {
  it('gives every address of one IPv6 /64 the same key', () => {
    expect(getClientIpKey(req('2001:db8:1:2::5'))).toBe(
      getClientIpKey(req('2001:db8:1:2:ffff::9')),
    );
  });

  it('keeps different /64 networks apart', () => {
    expect(getClientIpKey(req('2001:db8:1:2::5'))).not.toBe(getClientIpKey(req('2001:db8:1:3::5')));
  });

  it('keeps IPv4 and IPv4-mapped addresses as the plain address', () => {
    expect(getClientIpKey(req('203.0.113.7'))).toBe('203.0.113.7');
    expect(getClientIpKey(req('::ffff:203.0.113.7'))).toBe('203.0.113.7');
  });

  it("keeps loopback as 'unknown', like getClientIp", () => {
    expect(getClientIpKey(req('::1'))).toBe('unknown');
    expect(getClientIpKey(req('127.0.0.1'))).toBe('unknown');
  });
});

describe('rate limiters', () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === 'tests' ? [] : files(path);
      return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
    });

  it('do not key on the full client address', () => {
    const offenders = files(join(__dirname, '..')).filter((path) =>
      /keyGenerator:[^\n]*getClientIp\(/.test(readFileSync(path, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
