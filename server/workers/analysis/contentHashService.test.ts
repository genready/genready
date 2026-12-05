import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const execute = vi.fn();
vi.mock('../../db', () => ({ db: { execute: (q: SQL) => execute(q) } }));

import { cloneCachedResult } from './contentHashService';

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

  it('reports a clone that happened', async () => {
    execute.mockResolvedValue({ rowCount: 1 });
    expect(await cloneCachedResult('source-id', 'target-id')).toBe(true);
  });
});
