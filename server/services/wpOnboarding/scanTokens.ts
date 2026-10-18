import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SCAN_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes as base64url without padding: 43 characters. */
export function newScanToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The only form of the token that GenReady stores. */
export function hashScanToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function tokenMatchesHash(token: string, storedHash: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(storedHash)) return false;
  const presented = Buffer.from(hashScanToken(token), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return timingSafeEqual(presented, stored);
}

/**
 * The scan token from "Authorization: Bearer <token>", or null. The scheme
 * is case-insensitive (RFC 9110 11.1).
 */
export function bearerScanToken(header: string | undefined): string | null {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec((header ?? '').trim());
  return match ? match[1] : null;
}
