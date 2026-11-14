import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const { where } = vi.hoisted(() => {
  const chain: Record<string, unknown> = {};
  const where = vi.fn(() => chain);
  Object.assign(chain, {
    orderBy: () => chain,
    limit: () => chain,
    offset: () => Promise.resolve([]),
    then: (resolve: (rows: unknown[]) => unknown) => resolve([{ count: 0 }]),
  });
  return { where };
});

vi.mock('../db', () => ({
  db: { select: vi.fn(() => ({ from: vi.fn(() => ({ where })) })) },
  pool: {},
}));

import { storage } from '../storage';

const render = (call: unknown[] | undefined) => new PgDialect().sqlToQuery(call?.[0] as SQL).sql;

describe('storage.getUserReports ownership', () => {
  beforeEach(() => vi.clearAllMocks());

  // Account B signed in on the browser account A used: the shared session id
  // must not pull A's reports into B's list or count.
  it("does not list another account's reports through the browser session", async () => {
    await storage.getUserReports({ userId: 'user-b', sessionId: 'browser-session' });

    expect(where).toHaveBeenCalledTimes(2);
    for (const call of where.mock.calls) {
      expect(render(call)).toMatch(
        /"session_id" = \$\d+ and "analysis_reports"\."user_id" is null/,
      );
    }
  });
});
