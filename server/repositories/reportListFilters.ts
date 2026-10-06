import { eq, gte, ilike, type SQL } from 'drizzle-orm';
import { analysisReports } from '@shared/schemas/reports';

export interface ReportListFilterParams {
  /** A stored status, or the API's word 'completed' for 'complete'. */
  status?: string;
  since?: Date;
  /** Part of the URL; LIKE wildcards in it match literally. */
  urlContains?: string;
}

/**
 * The optional filters on a report list, as conditions to AND with the
 * ownership condition. Kept apart from storage so the SQL can be tested
 * without a database: the v1 list once validated these and then dropped them.
 */
export function reportListFilters(params: ReportListFilterParams): SQL[] {
  const conditions: SQL[] = [];
  if (params.status) {
    const status = params.status === 'completed' ? 'complete' : params.status;
    conditions.push(eq(analysisReports.status, status));
  }
  if (params.since) {
    conditions.push(gte(analysisReports.createdAt, params.since));
  }
  if (params.urlContains) {
    const escaped = params.urlContains.replace(/[%_\\]/g, '\\$&');
    conditions.push(ilike(analysisReports.url, `%${escaped}%`));
  }
  return conditions;
}
