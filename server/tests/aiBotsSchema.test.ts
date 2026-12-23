import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import * as schema from '@shared/schemas/aiBots';

// Production applies the Drizzle schema with `drizzle-kit push`. A name in the
// SQL that differs from the name in the schema makes the next push drop and
// create the object. So every name, table and column here must be in the SQL.

const sqlText = readFileSync(resolve(__dirname, '../../migrations/0037_ai_bots.sql'), 'utf8')
  // The header comment lists the table names too: keep the statements only.
  .split('\n')
  .filter((line) => !line.startsWith('--'))
  .join('\n');

const tables: PgTable[] = [
  schema.cloudflareConnections,
  schema.cloudflareZones,
  schema.cloudflareDomainLinks,
  schema.aiBotSites,
  schema.aiBotIntentionalBlocks,
  schema.aiBotDaily,
  schema.aiBotPageDaily,
];
const MAX_NAME = 63;

describe('ai bot tables and migrations/0037_ai_bots.sql', () => {
  it('covers 7 tables', () => {
    expect(tables.map((t) => getTableConfig(t).name).sort()).toEqual([
      'ai_bot_daily',
      'ai_bot_intentional_blocks',
      'ai_bot_page_daily',
      'ai_bot_sites',
      'cloudflare_connections',
      'cloudflare_domain_links',
      'cloudflare_zones',
    ]);
  });

  it.each(tables.map((t) => [getTableConfig(t).name, t] as const))(
    '%s: table, columns, constraint names and index names are in the SQL',
    (name, table) => {
      const config = getTableConfig(table);
      expect(sqlText).toContain(`CREATE TABLE IF NOT EXISTS ${name} (`);
      for (const column of config.columns)
        expect(sqlText, column.name).toMatch(new RegExp(`^  ${column.name} `, 'm'));
      const names: string[] = [
        ...config.foreignKeys.map((fk) => fk.getName()),
        ...config.primaryKeys.map((pk) => pk.getName()),
        ...config.indexes.flatMap((i) => (i.config.name ? [i.config.name] : [])),
      ];
      for (const n of names) {
        expect(n.length, n).toBeLessThanOrEqual(MAX_NAME);
        expect(sqlText, n).toContain(n);
      }
    },
  );

  it('has no inline REFERENCES: the default name of Postgres differs from the name of drizzle-kit', () => {
    expect(sqlText).not.toMatch(/uuid[^,\n]*\bREFERENCES\b/);
  });
});
