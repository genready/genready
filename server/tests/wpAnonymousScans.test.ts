import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

const h = vi.hoisted(() => ({
  inserts: [] as Array<{ table: string; values: Record<string, unknown> }>,
}));

vi.mock('../db', async () => {
  const { getTableName } = await import('drizzle-orm');
  const tx = {
    insert: (table: any) => ({
      values: (values: Record<string, unknown>) => {
        const p = (async () => {
          h.inserts.push({ table: getTableName(table), values });
          return [{ id: '22222222-2222-4222-8222-222222222222' }];
        })();
        return Object.assign(p, { returning: () => p });
      },
    }),
  };
  return { db: { transaction: async (fn: (t: unknown) => Promise<unknown>) => fn(tx) }, pool: {} };
});

import {
  bearerScanToken,
  hashScanToken,
  newScanToken,
  tokenMatchesHash,
} from '../services/wpOnboarding/scanTokens';
import {
  isPluginVersion,
  pluginVersionFromUserAgent,
} from '../services/wpOnboarding/pluginVersion';
import {
  adoptionCandidatesQuery,
  anonymousScanReportQuery,
  anonymousScanTokenQuery,
  expiredScanTokensQuery,
  insertAnonymousScan,
  scanTokenCutoff,
} from '../services/wpOnboarding/anonymousScanStore';
import type { DbExecutor } from '../dbExecutor';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const mockDb = async () =>
  (await import('drizzle-orm/neon-serverless')).drizzle.mock() as unknown as DbExecutor;

beforeEach(() => {
  h.inserts.length = 0;
});

describe('scan tokens', () => {
  it('makes 43 base64url characters from 32 random bytes', () => {
    const a = newScanToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(newScanToken()).not.toBe(a);
  });

  it('hashes with SHA-256 hex and compares in constant time', () => {
    const t = newScanToken();
    expect(hashScanToken(t)).toBe(sha(t));
    expect(tokenMatchesHash(t, sha(t))).toBe(true);
    expect(tokenMatchesHash(newScanToken(), sha(t))).toBe(false);
    expect(tokenMatchesHash(t, 'not-a-hash')).toBe(false);
  });

  it('reads the token only from a Bearer header', () => {
    const t = newScanToken();
    expect(bearerScanToken(`Bearer ${t}`)).toBe(t);
    expect(bearerScanToken(`bearer ${t}`)).toBe(t);
    expect(bearerScanToken(`BEARER ${t}`)).toBe(t);
    expect(bearerScanToken(`Basic ${t}`)).toBeNull();
    expect(bearerScanToken('Bearer short')).toBeNull();
    expect(bearerScanToken(undefined)).toBeNull();
  });
});

describe('plugin version', () => {
  it('accepts 1.2.3 with an optional suffix, at most 32 characters', () => {
    expect(isPluginVersion('1.0.0')).toBe(true);
    expect(isPluginVersion('1.0.0-beta.2')).toBe(true);
    expect(isPluginVersion('1.0')).toBe(false);
    expect(isPluginVersion(`1.0.0${'a'.repeat(28)}`)).toBe(false);
  });

  it('reads 1.0.0 from the plugin User-Agent', () => {
    expect(pluginVersionFromUserAgent('GenReady-WordPress/1.0.0; WordPress/6.8')).toBe('1.0.0');
    expect(pluginVersionFromUserAgent('Mozilla/5.0')).toBeNull();
    expect(pluginVersionFromUserAgent(undefined)).toBeNull();
  });
});

describe('insertAnonymousScan', () => {
  it('writes the report and the token row in one transaction, with no owner', async () => {
    const id = await insertAnonymousScan({
      url: 'https://example.com/pricing/',
      host: 'example.com',
      pluginVersion: '1.0.0',
      tokenHash: 'a'.repeat(64),
    });
    expect(id).toBe('22222222-2222-4222-8222-222222222222');
    expect(h.inserts[0]).toEqual({
      table: 'analysis_reports',
      values: {
        url: 'https://example.com/pricing/',
        userId: null,
        sessionId: null,
        finalScores: { apiScope: 'full', source: 'wordpress', pluginVersion: '1.0.0' },
      },
    });
    expect(h.inserts[1]).toEqual({
      table: 'wp_anonymous_scans',
      values: { reportId: id, host: 'example.com', tokenHash: 'a'.repeat(64) },
    });
  });
});

describe('queries', () => {
  const cutoff = new Date('2026-09-16T00:00:00Z');

  it('reads a scan only within 30 days and only while nobody owns its report', async () => {
    const executor = await mockDb();
    const id = '33333333-3333-4333-8333-333333333333';
    for (const query of [
      anonymousScanTokenQuery(executor, id, cutoff),
      anonymousScanReportQuery(executor, id, cutoff),
    ]) {
      const q = query.toSQL();
      expect(q.sql).toContain('"analysis_reports"."user_id" is null');
      expect(q.sql).toContain('"wp_anonymous_scans"."created_at" >');
      expect(q.sql).toContain('"wp_anonymous_scans"."report_id" =');
      expect(q.params).toContain(id);
    }
  });

  it('reads only the token hash before the token check', async () => {
    const q = anonymousScanTokenQuery(
      await mockDb(),
      '33333333-3333-4333-8333-333333333333',
      cutoff,
    ).toSQL();
    expect(q.sql).toMatch(/^select "wp_anonymous_scans"."token_hash" from "wp_anonymous_scans"/);
  });

  it('locks the adoption candidates of one host', async () => {
    const q = adoptionCandidatesQuery(await mockDb(), {
      host: 'example.com',
      tokenHashes: ['a'.repeat(64), 'b'.repeat(64)],
      cutoff,
    }).toSQL();
    expect(q.sql).toContain('for update');
    expect(q.sql).toContain('"wp_anonymous_scans"."token_hash" in (');
    expect(q.sql).toContain('"wp_anonymous_scans"."host" =');
    expect(q.sql).toContain('"analysis_reports"."user_id" is null');
    expect(q.params).toEqual(
      expect.arrayContaining(['example.com', 'a'.repeat(64), 'b'.repeat(64)]),
    );
  });

  it('deletes only token rows older than 30 days', async () => {
    const q = expiredScanTokensQuery(await mockDb(), cutoff).toSQL();
    expect(q.sql).toMatch(
      /^delete from "wp_anonymous_scans" where "wp_anonymous_scans"."created_at" < \$1/,
    );
  });

  it('puts the cutoff 30 days back', () => {
    const now = new Date('2026-10-16T12:00:00Z');
    expect(scanTokenCutoff(now).toISOString()).toBe('2026-09-16T12:00:00.000Z');
  });
});
