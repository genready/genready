import { describe, it, expect } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { findings } from '@shared/schemas/findings';
import { ruleVersionSql } from '../services/findings/ruleVersionSql';

describe('ruleVersionSql', () => {
  const query = new PgDialect().sqlToQuery(ruleVersionSql(findings.ruleId));

  it('builds a CASE over the rule id column that falls back to version 1', () => {
    const text = query.sql.toLowerCase();
    expect(text).toContain('case');
    expect(text).toContain('else 1');
  });

  it('binds every rule id as a parameter', () => {
    expect(query.params).toContain('crawl.robots.ai_blocked');
  });

  it('never writes a rule id into the SQL text', () => {
    expect(query.sql).not.toContain('crawl.robots.ai_blocked');
  });
});
