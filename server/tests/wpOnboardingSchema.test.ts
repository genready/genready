import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTableColumns, getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { analysisReports, wpAnonymousScans } from '@shared/schemas/reports';

const migration = () =>
  readFileSync(resolve(__dirname, '../../migrations/0023_wp_anonymous_onboarding.sql'), 'utf8');

describe('wp_anonymous_scans', () => {
  it('keys each row by its report and goes with a deleted report', () => {
    expect(getTableName(wpAnonymousScans)).toBe('wp_anonymous_scans');
    const cols = getTableColumns(wpAnonymousScans);
    expect(cols.reportId.name).toBe('report_id');
    expect(cols.reportId.primary).toBe(true);
    expect(cols.host.getSQLType()).toBe('varchar(253)');
    expect(cols.host.notNull).toBe(true);
    expect(cols.createdAt.notNull).toBe(true);
    const [fk] = getTableConfig(wpAnonymousScans).foreignKeys;
    expect(getTableName(fk.reference().foreignTable)).toBe(getTableName(analysisReports));
    expect(fk.onDelete).toBe('cascade');
  });

  it('stores a 64-character hash, one row for each hash', () => {
    const cols = getTableColumns(wpAnonymousScans);
    expect(cols.tokenHash.getSQLType()).toBe('varchar(64)');
    const unique = getTableConfig(wpAnonymousScans).indexes.find(
      (i) => i.config.name === 'uq_wp_anonymous_scans_token_hash',
    );
    expect(unique?.config.unique).toBe(true);
    const byAge = getTableConfig(wpAnonymousScans).indexes.find(
      (i) => i.config.name === 'idx_wp_anonymous_scans_created_at',
    );
    expect(byAge).toBeDefined();
  });
});

describe('users made by the plugin', () => {
  it('records who made the account and when its owner claimed it', () => {
    const cols = getTableColumns(users);
    expect(cols.createdVia.name).toBe('created_via');
    expect(cols.createdVia.getSQLType()).toBe('varchar(32)');
    expect(cols.createdVia.notNull).toBe(false);
    expect(cols.claimedAt.name).toBe('claimed_at');
    expect(cols.claimedAt.getSQLType()).toBe('timestamp with time zone');
    expect(cols.claimedAt.notNull).toBe(false);
  });

  it('has a partial index for the cleanup job', () => {
    const index = getTableConfig(users).indexes.find(
      (i) => i.config.name === 'idx_users_unclaimed_wordpress',
    );
    expect(index).toBeDefined();
    expect(index!.config.where).toBeDefined();
  });
});

describe('verification_method', () => {
  it('holds the 9-character method wordpress', () => {
    expect(getTableColumns(domains).verificationMethod.getSQLType()).toBe('varchar(16)');
  });
});

describe('migration 0023', () => {
  it('is idempotent and matches the schema', () => {
    const sql = migration();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS wp_anonymous_scans (');
    expect(sql).toContain(
      'report_id uuid PRIMARY KEY REFERENCES analysis_reports(id) ON DELETE CASCADE',
    );
    expect(sql).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_wp_anonymous_scans_token_hash ON wp_anonymous_scans (token_hash);',
    );
    expect(sql).toContain('ALTER TABLE users ADD COLUMN IF NOT EXISTS created_via varchar(32);');
    expect(sql).toContain('ALTER TABLE users ADD COLUMN IF NOT EXISTS claimed_at timestamptz;');
    expect(sql).toMatch(
      /CREATE INDEX IF NOT EXISTS idx_users_unclaimed_wordpress ON users \(created_at\)\s+WHERE created_via = 'wordpress' AND claimed_at IS NULL;/,
    );
    expect(sql).toContain('ALTER TABLE domains ALTER COLUMN verification_method TYPE varchar(16);');
  });
});
