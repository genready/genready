/**
 * SQL that gives a finding's rule version, for writing `verified_rule_version`.
 *
 * Built from RULES so one UPDATE can stamp many rows, each with its own rule's
 * version. Every id and version is a bound parameter. A rule id that is not in
 * RULES gets version 1, the same as `ruleVersion()` in shared/findings/alertable.ts.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { RULES } from '@shared/findings/rules';

export function ruleVersionSql(ruleIdColumn: AnyPgColumn): SQL {
  const branches = Object.values(RULES).map((rule) => sql`when ${rule.id} then ${rule.version}`);
  return sql`case ${ruleIdColumn} ${sql.join(branches, sql` `)} else 1 end`;
}
