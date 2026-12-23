import { describe, expect, it, vi } from 'vitest';
import { createHmac } from 'node:crypto';

vi.mock('../auth', () => ({
  deriveSubKey: (label: string) => createHmac('sha256', 'test-secret').update(label).digest(),
}));

import { PRINT_TOKEN_TTL_MS, signPrintToken, verifyPrintToken } from './printToken';

const OWNER = '11111111-1111-4111-8111-111111111111';
const CLIENT_A = '22222222-2222-4222-8222-222222222222';
const CLIENT_B = '33333333-3333-4333-8333-333333333333';
const T0 = new Date('2026-12-22T10:00:00Z');
const after = (ms: number) => new Date(T0.getTime() + ms);

describe('print token', () => {
  it('lives 120 seconds', () => {
    expect(PRINT_TOKEN_TTL_MS).toBe(120_000);
  });

  it('verifies for its client and gives the owner', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    expect(verifyPrintToken(token, CLIENT_A, after(1_000))).toEqual({
      ownerId: OWNER,
      issuedAt: T0,
    });
  });

  it('does not verify for another client', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    expect(verifyPrintToken(token, CLIENT_B, after(1_000))).toBeNull();
  });

  it('does not verify after 121 seconds, and still does at 120', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    expect(verifyPrintToken(token, CLIENT_A, after(120_000))).toEqual({
      ownerId: OWNER,
      issuedAt: T0,
    });
    expect(verifyPrintToken(token, CLIENT_A, after(121_000))).toBeNull();
  });

  it('does not verify before it was signed (a clock far in the past)', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    expect(verifyPrintToken(token, CLIENT_A, after(-60_000))).toBeNull();
  });

  it('does not verify with one changed character, at any position', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    for (let i = 0; i < token.length; i += 1) {
      const swap = token[i] === 'A' ? 'B' : 'A';
      const bad = `${token.slice(0, i)}${swap}${token.slice(i + 1)}`;
      expect(verifyPrintToken(bad, CLIENT_A, after(1_000)), `position ${i}`).toBeNull();
    }
  });

  it('does not verify a non-canonical copy of the MAC (same bytes, other last character)', () => {
    const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    const last = token.at(-1)!;
    // The MAC has 256 bits, so its 43rd character holds 4 bits and 2 bits that decoding drops.
    // Characters with the same top 4 bits decode to the same bytes.
    const base = ALPHABET.indexOf(last) & ~0b11;
    const siblings = [0, 1, 2, 3].map((n) => ALPHABET[base + n]).filter((c) => c !== last);
    expect(Buffer.from(token.split('.')[1], 'base64url')).toEqual(
      Buffer.from(`${token.split('.')[1].slice(0, -1)}${siblings[0]}`, 'base64url'),
    );
    for (const c of siblings) {
      expect(verifyPrintToken(`${token.slice(0, -1)}${c}`, CLIENT_A, after(1_000))).toBeNull();
    }
    expect(verifyPrintToken(token, CLIENT_A, after(1_000))).toEqual({
      ownerId: OWNER,
      issuedAt: T0,
    });
  });

  it('does not verify with another key', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0, Buffer.alloc(32, 1));
    expect(verifyPrintToken(token, CLIENT_A, after(1_000))).toBeNull();
    expect(verifyPrintToken(token, CLIENT_A, after(1_000), Buffer.alloc(32, 1))).toEqual({
      ownerId: OWNER,
      issuedAt: T0,
    });
  });

  it('refuses garbage without throwing', () => {
    for (const bad of ['', '.', 'a.b', 'a.b.c', 'x'.repeat(5_000), '{}', 'null.null']) {
      expect(verifyPrintToken(bad, CLIENT_A, T0), bad.slice(0, 10)).toBeNull();
    }
  });

  it('holds only characters that are safe in a cookie value', () => {
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, T0);
    expect(token).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  // The print data and the PDF cache version use the same time, also when a day ends between them.
  it('gives the time the token was signed, so the build uses the time of the PDF request', () => {
    const late = new Date('2026-12-23T23:59:59.500Z');
    const token = signPrintToken({ ownerId: OWNER, clientId: CLIENT_A }, late);
    const grant = verifyPrintToken(token, CLIENT_A, new Date(late.getTime() + 2_000));
    expect(grant?.issuedAt.toISOString()).toBe('2026-12-23T23:59:59.500Z');
  });
});
