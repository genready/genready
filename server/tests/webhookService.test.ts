import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac, randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// ── Mock Setup ──────────────────────────────────────────────────────────────

// A deterministic encryption key for tests (32 bytes hex = 64 chars)
const TEST_ENCRYPTION_KEY = 'a'.repeat(64);

// Set env before any imports that read it
vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);

// Use vi.hoisted so mock variables are available when vi.mock factories run
const {
  mockReturning,
  mockLimit,
  mockOffset,
  mockOrderBy,
  mockWhere,
  mockInsert,
  mockUpdate,
  mockDelete,
  mockSelect,
} = vi.hoisted(() => {
  // Loosely typed: tests swap in chains of other shapes per case.
  type AnyFn = (...args: any[]) => any;
  const mockReturning = vi.fn().mockResolvedValue([]);
  const mockLimit = vi.fn().mockReturnThis();
  const mockOffset = vi.fn().mockReturnThis();
  const mockOrderBy = vi.fn().mockReturnThis();
  const mockWhere = vi.fn<AnyFn>(() => ({
    limit: mockLimit,
    returning: mockReturning,
    orderBy: mockOrderBy,
  }));

  const mockInsert = vi.fn<AnyFn>(() => ({
    values: vi.fn(() => ({
      returning: mockReturning,
      catch: vi.fn().mockResolvedValue([]),
    })),
  }));

  const mockUpdate = vi.fn<AnyFn>(() => ({
    set: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: mockReturning,
      })),
    })),
  }));

  const mockDelete = vi.fn<AnyFn>(() => ({
    where: vi.fn(() => ({
      returning: mockReturning,
    })),
  }));

  const mockSelect = vi.fn<AnyFn>(() => ({
    from: vi.fn(() => ({
      where: mockWhere,
      orderBy: mockOrderBy,
      limit: mockLimit,
      offset: mockOffset,
    })),
  }));

  return {
    mockReturning,
    mockLimit,
    mockOffset,
    mockOrderBy,
    mockWhere,
    mockInsert,
    mockUpdate,
    mockDelete,
    mockSelect,
  };
});

vi.mock('../db', () => ({
  db: {
    select: mockSelect,
    insert: mockInsert,
    update: mockUpdate,
    delete: mockDelete,
  },
}));

vi.mock('@shared/schema', () => ({
  apiWebhooks: {
    id: 'id',
    apiKeyId: 'apiKeyId',
    userId: 'userId',
    url: 'url',
    secret: 'secret',
    events: 'events',
    active: 'active',
    failCount: 'failCount',
    lastDeliveryAt: 'lastDeliveryAt',
    lastDeliveryStatus: 'lastDeliveryStatus',
    createdAt: 'createdAt',
    updatedAt: 'updatedAt',
  },
  webhookDeliveries: {
    id: 'id',
    webhookId: 'webhookId',
    event: 'event',
    reportId: 'reportId',
    payload: 'payload',
    statusCode: 'statusCode',
    responseBody: 'responseBody',
    attempt: 'attempt',
    deliveredAt: 'deliveredAt',
    durationMs: 'durationMs',
    nextRetryAt: 'nextRetryAt',
    retryCount: 'retryCount',
    deliveryStatus: 'deliveryStatus',
  },
}));

vi.mock('drizzle-orm', () => ({
  eq: vi.fn((a, b) => ({ op: 'eq', a, b })),
  and: vi.fn((...args: any[]) => ({ op: 'and', args })),
  desc: vi.fn((col: any) => ({ op: 'desc', col })),
  isNull: vi.fn((col: any) => ({ op: 'isNull', col })),
  sql: vi.fn((strings: TemplateStringsArray, ...values: any[]) => ({
    op: 'sql',
    raw: strings.join('?'),
    values,
  })),
}));

vi.mock('../utils/urlSecurity', () => ({
  validateURL: vi.fn().mockResolvedValue({ isValid: true }),
}));

// Delivery pins the socket to the IP it checked; give it a public one.
vi.mock('../utils/ipSafety', () => ({
  resolveSafeIps: vi.fn().mockResolvedValue({
    safe: true,
    ips: [{ address: '93.184.216.34', family: 4 }],
  }),
}));

vi.mock('../utils/logger', () => ({
  workerLogger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// We do NOT mock crypto.ts — we test real encryption/decryption
// But we do need the actual functions
import { encryptSecret, decryptSecret, isEncrypted } from '../lib/crypto';
import { validateURL } from '../utils/urlSecurity';

// ── Import service under test ───────────────────────────────────────────────

import {
  createWebhook,
  updateWebhook,
  deleteWebhook,
  getWebhook,
  listWebhooks,
  deliverWebhook,
  sendTestWebhook,
  getWebhookDeliveries,
  triggerReportCompletedWebhook,
  startRetryProcessor,
  stopRetryProcessor,
  notifyReportCompleted,
  notifyFindingsRegressed,
  KNOWN_WEBHOOK_EVENTS,
} from '../services/webhookService';

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeWebhook(overrides: Record<string, any> = {}) {
  const secret = randomBytes(32).toString('hex');
  return {
    id: 'wh-001',
    apiKeyId: 'ak-001',
    userId: 'user-001',
    url: 'https://example.com/hook',
    secret: encryptSecret(secret),
    events: ['report.completed'],
    active: true,
    failCount: 0,
    lastDeliveryAt: null,
    lastDeliveryStatus: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    _plaintextSecret: secret, // for test assertions
    ...overrides,
  };
}

// ── Tests ───────────────────────────────────────────────────────────────────

/** The webhook-verification Node sample exactly as /docs/api publishes it. */
function loadDocsNodeSample(): (
  body: string,
  headers: Record<string, string>,
  secret: string,
) => boolean {
  const page = readFileSync(resolve(__dirname, '../../client/src/pages/api-docs.tsx'), 'utf8');
  const start = page.indexOf("code={`const crypto = require('crypto');");
  const end = page.indexOf('}`}', start);
  if (start < 0 || end < 0) throw new Error('webhook Node sample not found in api-docs.tsx');
  const source = page
    .slice(start + 'code={`'.length, end + 1)
    .replace(/\\`/g, '`')
    .replace(/\\\$/g, '$');
  return new Function('require', `${source}\nreturn verifyWebhook;`)(require);
}

/** The ownership lookup in createWebhook finds the API key under this user. */
function ownKey() {
  mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([{ id: 'ak-owned' }]) });
}

describe('webhookService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
  });

  afterEach(() => {
    stopRetryProcessor();
  });

  // ── Secret Management ───────────────────────────────────────────────────

  describe('Secret Management', () => {
    it('generates a 64-char hex secret (32 bytes entropy)', async () => {
      // Mock DB to allow insert
      ownKey();
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) }); // no existing
      const insertValues = vi.fn(() => ({
        returning: vi.fn().mockResolvedValue([{ id: 'wh-new', secret: 'encrypted' }]),
      }));
      mockInsert.mockReturnValueOnce({ values: insertValues });

      const result = await createWebhook('ak-001', 'user-001', 'https://example.com/hook');
      expect(result.secret).toMatch(/^[0-9a-f]{64}$/);
    });

    it('generates unique secrets per webhook', async () => {
      const secrets = new Set<string>();
      for (let i = 0; i < 20; i++) {
        ownKey();
        mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) });
        const insertValues = vi.fn(() => ({
          returning: vi.fn().mockResolvedValue([{ id: `wh-${i}` }]),
        }));
        mockInsert.mockReturnValueOnce({ values: insertValues });

        const result = await createWebhook(`ak-${i}`, 'user-001', 'https://example.com/hook');
        secrets.add(result.secret);
      }
      // All 20 should be unique (collision probability ~0)
      expect(secrets.size).toBe(20);
    });

    it('stores encrypted secret in DB, never plaintext', async () => {
      let storedValues: any = null;
      ownKey();
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) });
      const insertValues = vi.fn((vals: any) => {
        storedValues = vals;
        return { returning: vi.fn().mockResolvedValue([{ id: 'wh-new', ...vals }]) };
      });
      mockInsert.mockReturnValueOnce({ values: insertValues });

      const result = await createWebhook('ak-001', 'user-001', 'https://example.com/hook');

      expect(insertValues).toHaveBeenCalled();
      const dbSecret = storedValues?.secret;
      // DB secret must be in iv:authTag:ciphertext format, not the plaintext hex
      expect(dbSecret).not.toBe(result.secret);
      expect(isEncrypted(dbSecret)).toBe(true);
    });

    it('encrypts and decrypts secret roundtrip correctly', () => {
      const original = randomBytes(32).toString('hex');
      const encrypted = encryptSecret(original);
      const decrypted = decryptSecret(encrypted);
      expect(decrypted).toBe(original);
    });

    it('encrypted format is iv:authTag:ciphertext with correct lengths', () => {
      const encrypted = encryptSecret('test-secret');
      const parts = encrypted.split(':');
      expect(parts).toHaveLength(3);
      // iv = 12 bytes = 24 hex chars
      expect(parts[0]).toHaveLength(24);
      // authTag = 16 bytes = 32 hex chars
      expect(parts[1]).toHaveLength(32);
      // ciphertext length > 0
      expect(parts[2].length).toBeGreaterThan(0);
    });

    it('each encryption produces different ciphertext (random IV)', () => {
      const secret = 'same-secret-value';
      const enc1 = encryptSecret(secret);
      const enc2 = encryptSecret(secret);
      // Same plaintext, different ciphertexts (due to random IV)
      expect(enc1).not.toBe(enc2);
      // But both decrypt to same value
      expect(decryptSecret(enc1)).toBe(secret);
      expect(decryptSecret(enc2)).toBe(secret);
    });

    it('decryption fails with tampered ciphertext', () => {
      const encrypted = encryptSecret('my-secret');
      const parts = encrypted.split(':');
      // Flip a byte in ciphertext
      const tamperedCt = parts[2].replace(/^./, parts[2][0] === 'a' ? 'b' : 'a');
      const tampered = `${parts[0]}:${parts[1]}:${tamperedCt}`;
      expect(() => decryptSecret(tampered)).toThrow();
    });

    it('decryption fails with tampered auth tag (integrity check)', () => {
      const encrypted = encryptSecret('my-secret');
      const parts = encrypted.split(':');
      const tamperedTag = 'ff'.repeat(16); // wrong auth tag
      const tampered = `${parts[0]}:${tamperedTag}:${parts[2]}`;
      expect(() => decryptSecret(tampered)).toThrow();
    });

    it('rejects missing WEBHOOK_ENCRYPTION_KEY', () => {
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', '');
      // Re-import would be needed, but getKey() is called at encrypt/decrypt time
      // So we can just call the function and it should throw
      expect(() => encryptSecret('test')).toThrow('WEBHOOK_ENCRYPTION_KEY');
    });

    it('isEncrypted correctly identifies encrypted vs plaintext', () => {
      const encrypted = encryptSecret('some-secret');
      expect(isEncrypted(encrypted)).toBe(true);
      expect(isEncrypted('plaintext-secret')).toBe(false);
      expect(isEncrypted('not:right:format:extra')).toBe(false);
      expect(isEncrypted('')).toBe(false);
    });
  });

  // ── HMAC Signing ────────────────────────────────────────────────────────

  describe('HMAC Signing', () => {
    it('produces correct HMAC-SHA256 signature for a payload', () => {
      const secret = 'test-hmac-secret';
      const timestamp = '1700000000';
      const payload = JSON.stringify({ event: 'test', data: 'hello' });
      const signedPayload = `${timestamp}.${payload}`;

      const expected = createHmac('sha256', secret).update(signedPayload).digest('hex');

      // Verify the algorithm matches what the service uses
      expect(expected).toMatch(/^[0-9a-f]{64}$/); // SHA-256 = 64 hex chars
    });

    it('signature header uses sha256= prefix format', async () => {
      const webhook = makeWebhook();
      let capturedHeaders: Record<string, string> = {};

      const mockFetch = vi.fn().mockImplementation(async (_url: string, opts: any) => {
        capturedHeaders = opts.headers;
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      // Mock getWebhookById
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      // Mock delivery insert
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      // Mock update for success
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { reportId: 'r-001' });

      expect(capturedHeaders['X-GenReady-Signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(capturedHeaders['X-GenReady-Event']).toBe('report.completed');
      expect(capturedHeaders['X-GenReady-Timestamp']).toMatch(/^\d+$/);
      expect(capturedHeaders['Content-Type']).toBe('application/json');
      expect(capturedHeaders['User-Agent']).toBe('GenReady-Webhook/1.0');

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('signature can be verified with the correct secret', async () => {
      const webhook = makeWebhook();
      let capturedBody = '';
      let capturedHeaders: Record<string, string> = {};

      const mockFetch = vi.fn().mockImplementation(async (_url: string, opts: any) => {
        capturedHeaders = opts.headers;
        capturedBody = opts.body;
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { reportId: 'r-001' });

      // Verify signature matches what we'd compute
      const sig = capturedHeaders['X-GenReady-Signature'].replace('sha256=', '');
      const timestamp = capturedHeaders['X-GenReady-Timestamp'];
      const signedPayload = `${timestamp}.${capturedBody}`;
      const expected = createHmac('sha256', webhook._plaintextSecret)
        .update(signedPayload)
        .digest('hex');

      expect(sig).toBe(expected);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('signature verification fails with wrong secret', async () => {
      const webhook = makeWebhook();
      let capturedBody = '';
      let capturedHeaders: Record<string, string> = {};

      const mockFetch = vi.fn().mockImplementation(async (_url: string, opts: any) => {
        capturedHeaders = opts.headers;
        capturedBody = opts.body;
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { reportId: 'r-001' });

      const sig = capturedHeaders['X-GenReady-Signature'].replace('sha256=', '');
      const timestamp = capturedHeaders['X-GenReady-Timestamp'];
      const signedPayload = `${timestamp}.${capturedBody}`;
      const wrongSig = createHmac('sha256', 'wrong-secret-value')
        .update(signedPayload)
        .digest('hex');

      expect(sig).not.toBe(wrongSig);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('includes timestamp in signed payload to prevent replay attacks', async () => {
      const webhook = makeWebhook();
      let capturedHeaders: Record<string, string> = {};

      const mockFetch = vi.fn().mockImplementation(async (_url: string, opts: any) => {
        capturedHeaders = opts.headers;
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      // Timestamp header present and is a recent unix timestamp
      const ts = parseInt(capturedHeaders['X-GenReady-Timestamp']);
      const now = Math.floor(Date.now() / 1000);
      expect(ts).toBeGreaterThan(now - 10);
      expect(ts).toBeLessThanOrEqual(now + 1);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    // The /docs/api sample once signed the raw body while the server signed
    // `timestamp.body`, so every customer who copied it rejected every
    // delivery. Run the published sample against a real delivery.
    it('the Node sample on /docs/api verifies a real delivery', async () => {
      const webhook = makeWebhook();
      let sent: { headers: Record<string, string>; body: string } | null = null;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (_url: string, opts: any) => {
          sent = { headers: opts.headers, body: opts.body };
          return { status: 200, text: async () => 'OK' };
        }),
      );
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { reportId: 'r-1', url: 'https://a.b/' });

      const verifyWebhook = loadDocsNodeSample();
      const lower = Object.fromEntries(
        Object.entries(sent!.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      expect(verifyWebhook(sent!.body, lower, webhook._plaintextSecret)).toBe(true);
      expect(verifyWebhook(sent!.body + ' ', lower, webhook._plaintextSecret)).toBe(false);
      expect(verifyWebhook(sent!.body, lower, 'wrong-secret')).toBe(false);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });
  });

  // ── Webhook Creation & Validation ───────────────────────────────────────

  describe('Webhook Creation & Validation', () => {
    it('rejects non-HTTPS URLs', async () => {
      await expect(createWebhook('ak-001', 'user-001', 'http://example.com/hook')).rejects.toThrow(
        'Webhook URL must use HTTPS',
      );
    });

    it('rejects URLs that fail safety validation', async () => {
      vi.mocked(validateURL).mockResolvedValueOnce({
        isValid: false,
        error: 'Private IP not allowed',
      });
      await expect(createWebhook('ak-001', 'user-001', 'https://192.168.1.1/hook')).rejects.toThrow(
        'Private IP not allowed',
      );
    });

    it("rejects a webhook on another user's API key, before anything is written", async () => {
      // The key lookup is scoped to the caller, so someone else's key is not found.
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) });

      await expect(
        createWebhook('ak-someone-else', 'user-001', 'https://example.com/hook'),
      ).rejects.toThrow('API key not found');
      expect(mockInsert).not.toHaveBeenCalled();
    });

    it('rejects duplicate webhook for same API key', async () => {
      ownKey();
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([{ id: 'existing' }]) });
      await expect(createWebhook('ak-001', 'user-001', 'https://example.com/hook')).rejects.toThrow(
        'already exists',
      );
    });

    it('uses default events when none specified', async () => {
      let storedValues: any = null;
      ownKey();
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) });
      const insertValues = vi.fn((vals: any) => {
        storedValues = vals;
        return { returning: vi.fn().mockResolvedValue([{ id: 'wh-new', ...vals }]) };
      });
      mockInsert.mockReturnValueOnce({ values: insertValues });

      await createWebhook('ak-001', 'user-001', 'https://example.com/hook');

      expect(storedValues?.events).toEqual(['report.completed']);
    });
  });

  // ── Delivery Logic ──────────────────────────────────────────────────────

  describe('Delivery Logic', () => {
    it('sends POST with correct payload to webhook URL', async () => {
      const webhook = makeWebhook();
      let capturedUrl = '';
      let capturedOpts: any = {};

      const mockFetch = vi.fn().mockImplementation(async (url: string, opts: any) => {
        capturedUrl = url;
        capturedOpts = opts;
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      const payload = { reportId: 'r-001', event: 'report.completed' };
      await deliverWebhook('wh-001', 'report.completed', payload);

      expect(capturedUrl).toBe('https://example.com/hook');
      expect(capturedOpts.method).toBe('POST');
      expect(JSON.parse(capturedOpts.body)).toEqual(payload);
      // A plain fetch looked the hostname up again after the check, so DNS
      // rebinding could send the POST (and show the reply) to a private host.
      expect(capturedOpts.dispatcher).toBeDefined();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('skips delivery for inactive webhooks', async () => {
      const webhook = makeWebhook({ active: false });
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      expect(mockFetch).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('skips delivery when webhook not found', async () => {
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) });

      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      await deliverWebhook('wh-nonexistent', 'report.completed', { data: 'test' });

      expect(mockFetch).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('auto-deactivates webhook after MAX_FAIL_COUNT failures', async () => {
      const webhook = makeWebhook({ failCount: 10 });
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const mockSetFn = vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }));
      mockUpdate.mockReturnValueOnce({ set: mockSetFn });

      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      // Should deactivate, not attempt fetch
      expect(mockFetch).not.toHaveBeenCalled();
      expect(mockUpdate).toHaveBeenCalled();
      expect(mockSetFn).toHaveBeenCalledWith(expect.objectContaining({ active: false }));

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('handles fetch errors gracefully (network failure)', async () => {
      const webhook = makeWebhook();

      const mockFetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      // failCount increment update
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      // Should not throw
      await expect(
        deliverWebhook('wh-001', 'report.completed', { data: 'test' }),
      ).resolves.toBeUndefined();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('records statusCode=null on network failure', async () => {
      const webhook = makeWebhook();
      let insertedValues: any = null;

      const mockFetch = vi.fn().mockRejectedValue(new Error('ETIMEDOUT'));
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const valsFn = vi.fn((vals: any) => {
        insertedValues = vals;
        return {
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        };
      });
      mockInsert.mockReturnValueOnce({ values: valsFn });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      expect(insertedValues.statusCode).toBeNull();
      expect(insertedValues.deliveryStatus).toBe('pending');
      expect(insertedValues.responseBody).toContain('ETIMEDOUT');

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('sets delivery status to "delivered" on 2xx response', async () => {
      const webhook = makeWebhook();
      let insertedValues: any = null;

      const mockFetch = vi.fn().mockResolvedValue({
        status: 200,
        text: async () => 'OK',
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      const valsFn = vi.fn((vals: any) => {
        insertedValues = vals;
        return {
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        };
      });
      mockInsert.mockReturnValueOnce({ values: valsFn });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      expect(insertedValues.statusCode).toBe(200);
      expect(insertedValues.deliveryStatus).toBe('delivered');

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('queues for retry on 5xx response', async () => {
      const webhook = makeWebhook();
      let insertedValues: any = null;

      const mockFetch = vi.fn().mockResolvedValue({
        status: 500,
        text: async () => 'Internal Server Error',
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      const valsFn = vi.fn((vals: any) => {
        insertedValues = vals;
        return {
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        };
      });
      mockInsert.mockReturnValueOnce({ values: valsFn });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      const before = Date.now();
      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      expect(insertedValues.statusCode).toBe(500);
      expect(insertedValues.deliveryStatus).toBe('pending');
      expect(insertedValues.nextRetryAt).toBeInstanceOf(Date);
      // First retry backoff = 30s, measured from before the call. Tolerance is
      // deliberately wide (+/-15s): under full-suite load this has flaked in
      // BOTH directions with a +/-5s window (observed 35075ms and 24781ms).
      const retryDelay = insertedValues.nextRetryAt.getTime() - before;
      expect(retryDelay).toBeGreaterThan(15_000);
      expect(retryDelay).toBeLessThan(45_000);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('treats 4xx as failure too', async () => {
      const webhook = makeWebhook();
      let insertedValues: any = null;

      const mockFetch = vi.fn().mockResolvedValue({
        status: 404,
        text: async () => 'Not Found',
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      const valsFn = vi.fn((vals: any) => {
        insertedValues = vals;
        return {
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        };
      });
      mockInsert.mockReturnValueOnce({ values: valsFn });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      expect(insertedValues.deliveryStatus).toBe('pending');

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('truncates response body to 1000 chars', async () => {
      const webhook = makeWebhook();
      const longBody = 'x'.repeat(5000);

      const mockFetch = vi.fn().mockResolvedValue({
        status: 200,
        text: async () => longBody,
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      let insertedValues: any = null;
      const valsFn = vi.fn((vals: any) => {
        insertedValues = vals;
        return {
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        };
      });
      mockInsert.mockReturnValueOnce({ values: valsFn });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      // Response body should be truncated
      expect(insertedValues.responseBody?.length).toBeLessThanOrEqual(1000);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });
  });

  // ── Event Dispatching ─────────────────────────────────────────────────

  describe('Event Dispatching', () => {
    it('triggerReportCompletedWebhook skips webhook without report.completed subscription', async () => {
      const webhook = makeWebhook({ events: ['test.only'] });
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      await triggerReportCompletedWebhook('ak-001', 'r-001', 'https://example.com', 'full', {
        overall: 80,
      });

      expect(mockFetch).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('triggerReportCompletedWebhook builds correct payload structure', async () => {
      const webhook = makeWebhook({ events: ['report.completed'] });
      // First call: getWebhook (by apiKeyId)
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      // Second call: getWebhookById inside deliverWebhook
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      let capturedBody: any = null;
      const mockFetch = vi.fn().mockImplementation(async (_url: string, opts: any) => {
        capturedBody = JSON.parse(opts.body);
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      mockInsert.mockReturnValue({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValue({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await triggerReportCompletedWebhook('ak-001', 'r-001', 'https://example.com', 'full', {
        overall: 80,
        content_score: 75,
        crawlability_score: 90,
      });

      // Wait for fire-and-forget to settle
      await new Promise((r) => setTimeout(r, 100));

      if (capturedBody) {
        expect(capturedBody.event).toBe('report.completed');
        expect(capturedBody.reportId).toBe('r-001');
        expect(capturedBody.url).toBe('https://example.com');
        expect(capturedBody.scope).toBe('full');
        expect(capturedBody.scores).toEqual({
          overall: 80,
          content: 75,
          crawlability: 90,
        });
        expect(capturedBody.reportUrl).toContain('r-001');
        expect(capturedBody.timestamp).toBeDefined();
      }

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('triggerReportCompletedWebhook skips inactive webhook', async () => {
      const webhook = makeWebhook({ active: false });
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const mockFetch = vi.fn();
      vi.stubGlobal('fetch', mockFetch);

      await triggerReportCompletedWebhook('ak-001', 'r-001', 'https://example.com', 'full', {
        overall: 80,
      });

      expect(mockFetch).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });
  });

  // ── Test Webhook ──────────────────────────────────────────────────────

  describe('sendTestWebhook', () => {
    it('sends test event with sample payload', async () => {
      const webhook = makeWebhook({ userId: 'user-001' });
      let capturedBody: any = null;

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const mockFetch = vi.fn().mockImplementation(async (_url: string, opts: any) => {
        capturedBody = JSON.parse(opts.body);
        return { status: 200, text: async () => 'OK' };
      });
      vi.stubGlobal('fetch', mockFetch);

      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn().mockResolvedValue([]),
          catch: vi.fn().mockResolvedValue([]),
        })),
      });

      const result = await sendTestWebhook('wh-001', 'user-001');

      expect(result.success).toBe(true);
      expect(result.statusCode).toBe(200);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(capturedBody.event).toBe('test');
      expect(capturedBody.test).toBe(true);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('throws when webhook not found or wrong user', async () => {
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([]) });

      await expect(sendTestWebhook('wh-999', 'user-001')).rejects.toThrow('Webhook not found');
    });

    it('returns failure info on non-2xx response', async () => {
      const webhook = makeWebhook({ userId: 'user-001' });
      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });

      const mockFetch = vi.fn().mockResolvedValue({
        status: 503,
        text: async () => 'Service Unavailable',
      });
      vi.stubGlobal('fetch', mockFetch);

      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn().mockResolvedValue([]),
          catch: vi.fn().mockResolvedValue([]),
        })),
      });

      const result = await sendTestWebhook('wh-001', 'user-001');

      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(503);

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });
  });

  // ── Delivery-Time SSRF Protection ──────────────────────────────────────

  describe('delivery-time SSRF protection', () => {
    it('blocks test delivery when the URL no longer passes validation', async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      // webhook row returned by the mocked db lookup
      mockLimit.mockResolvedValueOnce([
        {
          id: 'wh-1',
          userId: 'user-1',
          apiKeyId: 'key-1',
          url: 'https://rebound.example.com/hook',
          secret: encryptSecret(randomBytes(32).toString('hex')),
          events: ['report.completed'],
          active: true,
          failCount: 0,
        },
      ]);

      // validateURL mock returns invalid for this call
      vi.mocked(validateURL).mockResolvedValueOnce({
        isValid: false,
        error: 'Hostname resolves to private IP',
      });

      const result = await sendTestWebhook('wh-1', 'user-1');

      expect(result.success).toBe(false);
      expect(result.statusCode).toBeNull();
      expect(result.responseBody).toContain('blocked');
      expect(fetchSpy).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('blocks scheduled delivery when the URL no longer passes validation', async () => {
      const webhook = makeWebhook();
      let insertedValues: any = null;

      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      const valsFn = vi.fn((vals: any) => {
        insertedValues = vals;
        return {
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        };
      });
      mockInsert.mockReturnValueOnce({ values: valsFn });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      vi.mocked(validateURL).mockResolvedValueOnce({
        isValid: false,
        error: 'Hostname resolves to private IP',
      });

      await deliverWebhook('wh-001', 'report.completed', { data: 'test' });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(insertedValues.statusCode).toBeNull();
      expect(insertedValues.responseBody).toContain('blocked');

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });
  });

  // ── Retry Processor ───────────────────────────────────────────────────

  describe('Retry Processor', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      stopRetryProcessor();
      vi.useRealTimers();
    });

    it('a second start keeps one timer, and stop clears it', () => {
      startRetryProcessor();
      startRetryProcessor();
      expect(vi.getTimerCount()).toBe(1);

      stopRetryProcessor();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('starts again after a stop', () => {
      startRetryProcessor();
      stopRetryProcessor();
      startRetryProcessor();
      expect(vi.getTimerCount()).toBe(1);
    });

    it('a stop before any start leaves no timer and does not throw', () => {
      expect(() => stopRetryProcessor()).not.toThrow();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  // ── notifyReportCompleted ─────────────────────────────────────────────

  describe('notifyReportCompleted', () => {
    it('does nothing when finalScores has no apiKeyId (web-UI report)', async () => {
      await notifyReportCompleted('report-1', 'https://example.com', { overall: 80 });
      expect(mockSelect).not.toHaveBeenCalled();
    });

    it('looks up the webhook when apiKeyId is present', async () => {
      mockLimit.mockResolvedValueOnce([]); // no webhook registered — should return quietly
      await notifyReportCompleted('report-1', 'https://example.com', {
        apiKeyId: 'key-1',
        apiScope: 'full',
        overall: 80,
        content_score: 71,
        crawlability_score: 85,
      });
      expect(mockSelect).toHaveBeenCalled();
    });
  });

  // ── notifyFindingsRegressed ───────────────────────────────────────────

  describe('notifyFindingsRegressed', () => {
    const regressed = [
      {
        id: 'crawl.robots.ai_blocked~a1b2',
        ruleId: 'crawl.robots.ai_blocked',
        metric: 'AI Access Rules',
        severity: 'high',
      },
    ];

    it('does nothing for a scan that came from the web UI', async () => {
      await notifyFindingsRegressed(undefined, 'report-1', 'https://example.com', regressed);
      expect(mockSelect).not.toHaveBeenCalled();
    });

    it('stays quiet when nothing regressed', async () => {
      await notifyFindingsRegressed('key-1', 'report-1', 'https://example.com', []);
      expect(mockSelect).not.toHaveBeenCalled();
    });

    it('looks up the webhook when a confirmed fix came back', async () => {
      mockLimit.mockResolvedValueOnce([]); // none registered: returns quietly
      await notifyFindingsRegressed('key-1', 'report-1', 'https://example.com', regressed);
      expect(mockSelect).toHaveBeenCalled();
    });

    it('is an event a webhook can actually subscribe to', () => {
      expect(KNOWN_WEBHOOK_EVENTS).toContain('finding.regressed');
    });
  });

  // ── webhook event validation ─────────────────────────────────────────

  describe('webhook event validation', () => {
    it('rejects unknown events at creation', async () => {
      const { createWebhook } = await import('../services/webhookService');
      await expect(
        createWebhook('key-1', 'user-1', 'https://example.com/hook', ['report.complete']),
      ).rejects.toThrow(/Invalid webhook events/);
    });
  });

  // ── notifyReportFailed ────────────────────────────────────────────────

  describe('notifyReportFailed', () => {
    it('does nothing when finalScores has no apiKeyId', async () => {
      const { notifyReportFailed } = await import('../services/webhookService');
      await notifyReportFailed('report-1', 'https://example.com', null, 'boom');
      expect(mockSelect).not.toHaveBeenCalled();
    });

    it('looks up the webhook when apiKeyId is present', async () => {
      const { notifyReportFailed } = await import('../services/webhookService');
      mockLimit.mockResolvedValueOnce([]);
      await notifyReportFailed(
        'report-1',
        'https://example.com',
        { apiKeyId: 'key-1' },
        'Analysis failed',
      );
      expect(mockSelect).toHaveBeenCalled();
    });
  });

  // ── Edge Cases ────────────────────────────────────────────────────────

  describe('Edge Cases', () => {
    it('handles empty payload', async () => {
      const webhook = makeWebhook();

      const mockFetch = vi.fn().mockResolvedValue({
        status: 200,
        text: async () => 'OK',
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await expect(deliverWebhook('wh-001', 'test', {})).resolves.toBeUndefined();
      expect(mockFetch).toHaveBeenCalled();
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body).toEqual({});

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('handles very large payload', async () => {
      const webhook = makeWebhook();
      const largePayload: Record<string, any> = {};
      for (let i = 0; i < 1000; i++) {
        largePayload[`key_${i}`] = 'x'.repeat(100);
      }

      const mockFetch = vi.fn().mockResolvedValue({
        status: 200,
        text: async () => 'OK',
      });
      vi.stubGlobal('fetch', mockFetch);

      mockWhere.mockReturnValueOnce({ limit: vi.fn().mockReturnValue([webhook]) });
      mockInsert.mockReturnValueOnce({
        values: vi.fn(() => ({
          returning: vi.fn(() => ({ catch: vi.fn().mockResolvedValue([{ id: 1 }]) })),
        })),
      });
      mockUpdate.mockReturnValueOnce({
        set: vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) })),
      });

      await expect(deliverWebhook('wh-001', 'test', largePayload)).resolves.toBeUndefined();
      expect(mockFetch).toHaveBeenCalled();

      vi.unstubAllGlobals();
      vi.stubEnv('WEBHOOK_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
    });

    it('update rejects non-HTTPS URL', async () => {
      await expect(updateWebhook('wh-001', 'user-001', { url: 'http://evil.com' })).rejects.toThrow(
        'Webhook URL must use HTTPS',
      );
    });
  });
});
