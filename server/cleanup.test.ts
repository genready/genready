import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';

// The privacy policy promises analytics events are deleted after 12 months.
// This checks the purge targets app_events with a cutoff exactly that far back.

const { deletes } = vi.hoisted(() => ({
  deletes: [] as { table: unknown; where?: unknown }[],
}));

vi.mock('./db', () => ({
  pool: {},
  db: {
    delete: (table: unknown) => {
      const call: { table: unknown; where?: unknown } = { table };
      deletes.push(call);
      return {
        where: (w: unknown) => {
          call.where = w;
          return Promise.resolve();
        },
      };
    },
  },
}));

vi.mock('./storage', () => ({ storage: {} }));

import { purgeOldAnalyticsEvents } from './cleanup';
import { appEvents } from '@shared/schemas/analytics';

beforeEach(() => {
  deletes.length = 0;
});

describe('purgeOldAnalyticsEvents', () => {
  it('deletes app_events created more than 365 days ago', async () => {
    await purgeOldAnalyticsEvents(new Date('2026-09-29T00:00:00Z'));

    expect(deletes).toHaveLength(1);
    expect(deletes[0].table).toBe(appEvents);

    const query = new PgDialect().sqlToQuery(deletes[0].where as any);
    expect(query.sql).toContain('"created_at" <');
    expect(query.params).toHaveLength(1);
    expect(new Date(query.params[0] as string).toISOString()).toBe('2025-09-29T00:00:00.000Z');
  });
});
