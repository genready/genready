import {
  analysisReports,
  type AnalysisReport,
  type InsertAnalysisReport,
} from '@shared/schemas/reports';
import { db, pool } from '../db';
import type { PoolClient } from '@neondatabase/serverless';
import { eq, sql, desc, or, and, isNull, ilike, gte } from 'drizzle-orm';
import { convertRowToCamelCase, convertRowsToCamelCase } from './helpers';
import type { UserContext } from '../storage';

// Columns returned for list views — excludes large text columns not needed in sidebars/tables
const ANALYSIS_REPORT_LIST_COLUMNS = `
  id, user_id, session_id, url, status, error_message,
  final_scores, screenshot_url, content_author,
  content_published_date, content_last_updated_date,
  created_at, updated_at
`;

export class ReportRepository {
  // Execute a raw SQL callback with RLS user context set on a dedicated connection.
  // Combines BEGIN + set_config into a single round-trip, reducing from 4 to 2-3.
  private async withRlsContext<T>(
    userContext: UserContext,
    queryFn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.user_id', $1, true), set_config('app.user_role', $2, true)`,
        [userContext.userId, userContext.role],
      );
      const result = await queryFn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createAnalysisReport(
    report: InsertAnalysisReport,
    userContext?: UserContext,
  ): Promise<AnalysisReport> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          `INSERT INTO analysis_reports (user_id, session_id, url, status)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [report.userId ?? null, report.sessionId ?? null, report.url, 'processing'],
        );
        return convertRowToCamelCase<AnalysisReport>(result.rows[0]);
      });
    }

    const [created] = await db.insert(analysisReports).values(report).returning();
    return created;
  }

  async getAnalysisReportStatus(
    id: string,
    userContext?: UserContext,
  ): Promise<
    | Pick<
        AnalysisReport,
        'id' | 'status' | 'errorMessage' | 'finalScores' | 'url' | 'createdAt' | 'updatedAt' | 'screenshotUrl'
      >
    | undefined
  > {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          'SELECT id, status, error_message, final_scores, url, current_stage, created_at, updated_at, screenshot_url FROM analysis_reports WHERE id = $1',
          [id],
        );
        return result.rows[0] ? convertRowToCamelCase(result.rows[0]) : undefined;
      });
    }

    const [report] = await db
      .select({
        id: analysisReports.id,
        status: analysisReports.status,
        errorMessage: analysisReports.errorMessage,
        finalScores: analysisReports.finalScores,
        url: analysisReports.url,
        currentStage: analysisReports.currentStage,
        createdAt: analysisReports.createdAt,
        updatedAt: analysisReports.updatedAt,
        screenshotUrl: analysisReports.screenshotUrl,
      })
      .from(analysisReports)
      .where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async getAnalysisReport(
    id: string,
    userContext?: UserContext,
  ): Promise<AnalysisReport | undefined> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query('SELECT * FROM analysis_reports WHERE id = $1', [id]);
        return result.rows[0] ? convertRowToCamelCase<AnalysisReport>(result.rows[0]) : undefined;
      });
    }

    const [report] = await db.select().from(analysisReports).where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async updateAnalysisReport(
    id: string,
    updates: Partial<AnalysisReport>,
    userContext?: UserContext,
  ): Promise<AnalysisReport> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        // Convert camelCase keys to snake_case for SQL (Issue #12)
        const camelToSnake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
        const updateFields = Object.keys(updates).filter((key) => key !== 'id');
        const setClause = updateFields
          .map((field, index) => `${camelToSnake(field)} = $${index + 2}`)
          .join(', ');
        const values = [
          id,
          ...updateFields.map((field) => {
            const val = (updates as any)[field];
            // Serialize objects/arrays to JSON for jsonb columns
            return val !== null && typeof val === 'object' && !(val instanceof Date)
              ? JSON.stringify(val)
              : val;
          }),
        ];
        const query = `UPDATE analysis_reports SET ${setClause}, updated_at = NOW() WHERE id = $1 RETURNING *`;
        const result = await client.query(query, values);
        if (result.rows.length === 0) {
          throw new Error('Report not found or access denied');
        }
        return convertRowToCamelCase<AnalysisReport>(result.rows[0]);
      });
    }

    const [updated] = await db
      .update(analysisReports)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(analysisReports.id, id))
      .returning();
    return updated;
  }

  async getRecentAnalysisReports(limit = 20, userContext?: UserContext): Promise<AnalysisReport[]> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          `SELECT ${ANALYSIS_REPORT_LIST_COLUMNS}
           FROM analysis_reports
           ORDER BY created_at DESC
           LIMIT $1`,
          [limit],
        );
        return convertRowsToCamelCase<AnalysisReport>(result.rows);
      });
    }

    return (await db
      .select({
        id: analysisReports.id,
        userId: analysisReports.userId,
        sessionId: analysisReports.sessionId,
        url: analysisReports.url,
        status: analysisReports.status,
        errorMessage: analysisReports.errorMessage,
        finalScores: analysisReports.finalScores,
        screenshotUrl: analysisReports.screenshotUrl,
        contentAuthor: analysisReports.contentAuthor,
        contentPublishedDate: analysisReports.contentPublishedDate,
        contentLastUpdatedDate: analysisReports.contentLastUpdatedDate,
        createdAt: analysisReports.createdAt,
        updatedAt: analysisReports.updatedAt,
      })
      .from(analysisReports)
      .orderBy(desc(analysisReports.createdAt))
      .limit(limit)) as unknown as AnalysisReport[];
  }

  async getUserReports(params: {
    userId?: string;
    sessionId?: string;
    limit?: number;
    offset?: number;
    status?: string;
    since?: Date;
    urlContains?: string;
  }): Promise<{ reports: AnalysisReport[]; total: number }> {
    const { userId, sessionId, limit = 20, offset = 0, status, since, urlContains } = params;

    if (!userId && !sessionId) {
      return { reports: [], total: 0 };
    }

    // Build the ownership condition
    let ownershipCondition;
    if (userId && sessionId) {
      ownershipCondition = or(
        eq(analysisReports.userId, userId),
        eq(analysisReports.sessionId, sessionId),
      );
    } else if (userId) {
      ownershipCondition = eq(analysisReports.userId, userId);
    } else if (sessionId) {
      ownershipCondition = and(
        eq(analysisReports.sessionId, sessionId),
        isNull(analysisReports.userId),
      );
    }

    // Build filter conditions
    const conditions = [ownershipCondition!];

    if (status) {
      const normalizedStatus = status === 'completed' ? 'complete' : status;
      conditions.push(eq(analysisReports.status, normalizedStatus));
    }

    if (since) {
      conditions.push(gte(analysisReports.createdAt, since));
    }

    if (urlContains) {
      // Escape LIKE wildcards to prevent pattern injection
      const escaped = urlContains.replace(/[%_\\]/g, '\\$&');
      conditions.push(ilike(analysisReports.url, `%${escaped}%`));
    }

    const whereCondition = and(...conditions);

    // Get total count (with filters applied)
    const countResult = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(analysisReports)
      .where(whereCondition);
    const total = countResult[0]?.count || 0;

    // Get paginated reports — only list columns, not large text blobs
    const reports = await db
      .select({
        id: analysisReports.id,
        userId: analysisReports.userId,
        sessionId: analysisReports.sessionId,
        url: analysisReports.url,
        status: analysisReports.status,
        errorMessage: analysisReports.errorMessage,
        finalScores: analysisReports.finalScores,
        screenshotUrl: analysisReports.screenshotUrl,
        contentAuthor: analysisReports.contentAuthor,
        contentPublishedDate: analysisReports.contentPublishedDate,
        contentLastUpdatedDate: analysisReports.contentLastUpdatedDate,
        createdAt: analysisReports.createdAt,
        updatedAt: analysisReports.updatedAt,
      })
      .from(analysisReports)
      .where(whereCondition)
      .orderBy(desc(analysisReports.createdAt))
      .limit(limit)
      .offset(offset);

    return { reports: reports as unknown as AnalysisReport[], total };
  }

  async deleteReport(
    id: string,
    params: { userId?: string; sessionId?: string },
  ): Promise<boolean> {
    const { userId, sessionId } = params;

    if (!userId && !sessionId) {
      return false;
    }

    // Build the where condition - must match id AND (userId OR sessionId)
    let ownerCondition;
    if (userId) {
      ownerCondition = eq(analysisReports.userId, userId);
    } else if (sessionId) {
      ownerCondition = and(
        eq(analysisReports.sessionId, sessionId),
        isNull(analysisReports.userId),
      );
    }

    const result = await db
      .delete(analysisReports)
      .where(and(eq(analysisReports.id, id), ownerCondition))
      .returning({ id: analysisReports.id });

    return result.length > 0;
  }

  async transferSessionReportsToUser(sessionId: string, userId: string): Promise<number> {
    const result = await db
      .update(analysisReports)
      .set({ userId, updatedAt: new Date() })
      .where(and(eq(analysisReports.sessionId, sessionId), isNull(analysisReports.userId)))
      .returning({ id: analysisReports.id });

    return result.length;
  }

  async getReportsByUrl(
    url: string,
    userId?: string,
    sessionId?: string,
  ): Promise<AnalysisReport[]> {
    if (!userId && !sessionId) {
      return [];
    }

    let ownerCondition;
    if (userId) {
      ownerCondition = eq(analysisReports.userId, userId);
    } else {
      ownerCondition = and(
        eq(analysisReports.sessionId, sessionId!),
        isNull(analysisReports.userId),
      );
    }

    const reports = await db
      .select({
        id: analysisReports.id,
        userId: analysisReports.userId,
        sessionId: analysisReports.sessionId,
        url: analysisReports.url,
        status: analysisReports.status,
        errorMessage: analysisReports.errorMessage,
        finalScores: analysisReports.finalScores,
        screenshotUrl: analysisReports.screenshotUrl,
        deterministicData: analysisReports.deterministicData,
        llmData: analysisReports.llmData,
        aiPromptResults: analysisReports.aiPromptResults,
        contentAuthor: analysisReports.contentAuthor,
        contentPublishedDate: analysisReports.contentPublishedDate,
        contentLastUpdatedDate: analysisReports.contentLastUpdatedDate,
        createdAt: analysisReports.createdAt,
        updatedAt: analysisReports.updatedAt,
      })
      .from(analysisReports)
      .where(
        and(eq(analysisReports.url, url), eq(analysisReports.status, 'complete'), ownerCondition),
      )
      .orderBy(analysisReports.createdAt);

    return reports as unknown as AnalysisReport[];
  }
}

export const reportRepository = new ReportRepository();
