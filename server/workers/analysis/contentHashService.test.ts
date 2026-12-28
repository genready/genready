import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const execute = vi.fn();
const where = vi.fn();
vi.mock('../../db', () => {
  const query = {
    from: () => query,
    where: (q: SQL) => (where(q), query),
    orderBy: () => query,
    limit: async () => [],
  };
  return { db: { execute: (q: SQL) => execute(q), select: () => query } };
});

import { cloneCachedResult, findCachedAnalysis } from './contentHashService';

const dialect = new PgDialect();

describe('cloneCachedResult', () => {
  beforeEach(() => execute.mockReset());

  // A cancel that lands while the page is fetched must survive a cache hit.
  // The clone used to overwrite 'cancelled' with 'complete', and the worker
  // then sent report.completed for a report the client had cancelled.
  it('never clones into a cancelled report', async () => {
    execute.mockResolvedValue({ rowCount: 0 });
    expect(await cloneCachedResult('source-id', 'target-id')).toBe(false);
    const { sql: text, params } = dialect.sqlToQuery(execute.mock.calls[0][0]);
    expect(text).toContain("t.status <> 'cancelled'");
    expect(params).toEqual(['target-id', 'source-id']);
  });

  // Audit run-3 (low): the source row may belong to another tenant. Its
  // domain_id named that tenant's client in the cloner's PDF.
  it("keeps the target row's own domain and prompt positions", async () => {
    execute.mockResolvedValue({ rowCount: 1 });
    await cloneCachedResult('source-id', 'target-id');
    const { sql: text } = dialect.sqlToQuery(execute.mock.calls[0][0]);
    expect(text).not.toContain('domain_id');
    expect(text).not.toContain('ai_prompt_positions');
  });

  // The clone set 'complete' while robots.txt and the rest were still read
  // again, so a client could read the old crawlability result as the new one.
  it('leaves the status to the worker, which still checks the crawlability', async () => {
    execute.mockResolvedValue({ rowCount: 1 });
    await cloneCachedResult('source-id', 'target-id');
    const { sql: text } = dialect.sqlToQuery(execute.mock.calls[0][0]);
    expect(text).not.toMatch(/ status = /);
    expect(text).not.toContain("'complete'");
    expect(text).toContain('updated_at = NOW()');
  });

  // The scope, the key and the credit of the scan are in final_scores.
  it('keeps what the request of the target row stored', async () => {
    execute.mockResolvedValue({ rowCount: 1 });
    await cloneCachedResult('source-id', 'target-id');
    const { sql: text } = dialect.sqlToQuery(execute.mock.calls[0][0]);
    expect(text).not.toContain('final_scores');
    expect(text).not.toContain('from_cache');
  });

  it('reports a clone that happened', async () => {
    execute.mockResolvedValue({ rowCount: 1 });
    expect(await cloneCachedResult('source-id', 'target-id')).toBe(true);
  });
});

describe('findCachedAnalysis', () => {
  afterEach(() => vi.useRealTimers());

  // Each full scan pays for a screenshot, so a page whose AI call failed is
  // scanned in full again at most once an hour. The rows themselves are
  // checked in server/tests/analysisCache.db.test.ts.
  it('reuses a report whose AI call failed for one hour, and not through its clones', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 * 3600 * 1000 });
    const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    await findCachedAnalysis('https://example.com/', 'hash');
    const { sql: text, params } = dialect.sqlToQuery(where.mock.calls[0][0]);
    expect(text).toContain("'ai_status'->>'reason', 'no_key') in ('no_key', 'key_refused')");
    expect(text).toContain('"from_cache" = ');
    expect(params).toContain(hourAgo);
  });
});
