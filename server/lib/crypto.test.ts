import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomBytes } from 'crypto';
import { encryptSecret, decryptSecret } from './crypto';

const ENV_NAMES = ['WEBHOOK_ENCRYPTION_KEY', 'SEARCH_CONSOLE_TOKEN_KEY'] as const;

describe('crypto per-purpose keys', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of ENV_NAMES) saved[name] = process.env[name];
    process.env.WEBHOOK_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    process.env.SEARCH_CONSOLE_TOKEN_KEY = randomBytes(32).toString('hex');
  });

  afterEach(() => {
    for (const name of ENV_NAMES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('round-trips with SEARCH_CONSOLE_TOKEN_KEY', () => {
    const encrypted = encryptSecret('refresh-token', 'SEARCH_CONSOLE_TOKEN_KEY');
    expect(decryptSecret(encrypted, 'SEARCH_CONSOLE_TOKEN_KEY')).toBe('refresh-token');
  });

  it('a value encrypted with one key fails to decrypt with the other', () => {
    const encrypted = encryptSecret('refresh-token', 'SEARCH_CONSOLE_TOKEN_KEY');
    expect(() => decryptSecret(encrypted, 'WEBHOOK_ENCRYPTION_KEY')).toThrow();
    const other = encryptSecret('webhook-secret', 'WEBHOOK_ENCRYPTION_KEY');
    expect(() => decryptSecret(other, 'SEARCH_CONSOLE_TOKEN_KEY')).toThrow();
  });

  it('default key is WEBHOOK_ENCRYPTION_KEY', () => {
    const encrypted = encryptSecret('webhook-secret');
    expect(decryptSecret(encrypted, 'WEBHOOK_ENCRYPTION_KEY')).toBe('webhook-secret');
    expect(decryptSecret(encryptSecret('x', 'WEBHOOK_ENCRYPTION_KEY'))).toBe('x');
  });

  it('throws a message naming SEARCH_CONSOLE_TOKEN_KEY when it is missing', () => {
    delete process.env.SEARCH_CONSOLE_TOKEN_KEY;
    expect(() => encryptSecret('x', 'SEARCH_CONSOLE_TOKEN_KEY')).toThrow(
      /SEARCH_CONSOLE_TOKEN_KEY/,
    );
    expect(() => decryptSecret('aa:bb:cc', 'SEARCH_CONSOLE_TOKEN_KEY')).toThrow(
      /SEARCH_CONSOLE_TOKEN_KEY/,
    );
  });

  it('rejects a key that is not 64 hex characters', () => {
    process.env.SEARCH_CONSOLE_TOKEN_KEY = 'abc123';
    expect(() => encryptSecret('x', 'SEARCH_CONSOLE_TOKEN_KEY')).toThrow(/64-char hex/);
  });
});
