/**
 * AES-256-GCM encryption for secrets at rest (webhook secrets, Search Console tokens).
 * Each purpose has its own key in its own env var.
 *
 * Format: hex(iv):hex(authTag):hex(ciphertext)
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96 bits — recommended for GCM
const AUTH_TAG_LENGTH = 16; // 128 bits

export type EncryptionKeyEnv =
  'WEBHOOK_ENCRYPTION_KEY' | 'SEARCH_CONSOLE_TOKEN_KEY' | 'CLOUDFLARE_TOKEN_KEY';

function getKey(keyEnv: EncryptionKeyEnv): Buffer {
  const hex = process.env[keyEnv];
  if (!hex || hex.length !== 64) {
    throw new Error(
      `${keyEnv} must be a 64-char hex string (32 bytes). ` +
        "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypt a plaintext string.
 * Returns `iv:authTag:ciphertext` (all hex-encoded).
 */
export function encryptSecret(
  plaintext: string,
  keyEnv: EncryptionKeyEnv = 'WEBHOOK_ENCRYPTION_KEY',
): string {
  const key = getKey(keyEnv);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });

  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypt a previously encrypted string.
 * Expects `iv:authTag:ciphertext` (all hex-encoded).
 */
export function decryptSecret(
  encrypted: string,
  keyEnv: EncryptionKeyEnv = 'WEBHOOK_ENCRYPTION_KEY',
): string {
  const key = getKey(keyEnv);
  const parts = encrypted.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format (expected iv:authTag:ciphertext)');
  }

  const [ivHex, authTagHex, ciphertextHex] = parts;
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const ciphertext = Buffer.from(ciphertextHex, 'hex');

  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Check whether a value looks like an encrypted secret (iv:tag:ct format).
 */
export function isEncrypted(value: string): boolean {
  const parts = value.split(':');
  if (parts.length !== 3) return false;
  // iv = 12 bytes = 24 hex, authTag = 16 bytes = 32 hex, ciphertext > 0
  return parts[0].length === 24 && parts[1].length === 32 && parts[2].length > 0;
}
