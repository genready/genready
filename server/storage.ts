import { reportListFilters, type ReportListFilterParams } from './repositories/reportListFilters';
import {
  users,
  sessions,
  passwordResetTokens,
  anonymousScans,
  type User,
  type InsertUser,
  type RegisterUser,
  type Session,
  type InsertSession,
  type PasswordResetToken,
  type InsertPasswordResetToken,
} from '@shared/schemas/auth';
import {
  analysisReports,
  deletedScanTombstones,
  type AnalysisReport,
  type InsertAnalysisReport,
} from '@shared/schemas/reports';
import {
  aiPrompts,
  type AIPrompt,
  type InsertAIPrompt,
  type AppSetting,
  type InsertAppSetting,
} from '@shared/schemas/settings';
import {
  articles,
  blogSubcategories,
  type Article,
  type InsertArticle,
  type UpdateArticle,
  type BlogSubcategory,
  type InsertBlogSubcategory,
  type UpdateBlogSubcategory,
} from '@shared/schemas/articles';
import { securityLogs } from '@shared/schemas/security';
import { appEvents } from '@shared/schemas/analytics';
import { db, pool } from './db';
import { appSettingsStore } from './services/appSettingsStore';
import type { PoolClient } from '@neondatabase/serverless';
import { eq, ne, sql, desc, or, and, isNull, isNotNull, lt, gte, type SQL } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { deletedScanTombstoneFor, startOfUtcDay } from './services/scanTombstones';
import { revokeAllApiKeysForUser } from './services/apiKeyService';
import { revokeAllOAuthTokensForUser } from './services/oauth/tokens';
import { withSanitizedContent } from './utils/articleHtml';

// Helper function to convert snake_case keys to camelCase
// This is needed because raw SQL queries return snake_case column names,
// but Drizzle ORM returns camelCase property names
function snakeToCamelCase(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

function convertRowToCamelCase<T>(row: Record<string, any>): T {
  if (!row) return row;
  const result: Record<string, any> = {};
  for (const key of Object.keys(row)) {
    result[snakeToCamelCase(key)] = row[key];
  }
  return result as T;
}

function convertRowsToCamelCase<T>(rows: Record<string, any>[]): T[] {
  return rows.map((row) => convertRowToCamelCase<T>(row));
}

// User context for RLS
export interface UserContext {
  userId: string;
  role: string;
}

export interface IStorage {
  // User methods
  getUser(id: string): Promise<User | undefined>;
  /** Permanently delete a user and everything that cascades from them. */
  deleteUser(id: string): Promise<boolean>;
  getUserByEmail(email: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByGoogleId(googleId: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  createUserWithPassword(user: RegisterUser): Promise<User>;
  updateUser(id: string, updates: Partial<User>): Promise<User>;

  // Session methods
  createSession(session: InsertSession): Promise<Session>;
  getSession(token: string): Promise<Session | undefined>;
  deleteSession(token: string): Promise<void>;
  deleteSessionsByUserId(userId: string): Promise<void>;
  /** Deletes every session of the user except the one with `keepToken`. */
  deleteOtherSessions(userId: string, keepToken: string): Promise<void>;
  /** Revokes every API key and OAuth (MCP) token of the user. */
  revokeApiCredentialsForUser(userId: string): Promise<void>;
  deleteExpiredSessions(): Promise<void>;

  // Analysis report methods with user context for RLS
  createAnalysisReport(
    report: InsertAnalysisReport,
    userContext?: UserContext,
  ): Promise<AnalysisReport>;
  getAnalysisReportStatus(
    id: string,
    userContext?: UserContext,
  ): Promise<
    | Pick<
        AnalysisReport,
        | 'id'
        | 'userId'
        | 'status'
        | 'errorMessage'
        | 'finalScores'
        | 'url'
        | 'createdAt'
        | 'updatedAt'
      >
    | undefined
  >;
  getAnalysisReport(id: string, userContext?: UserContext): Promise<AnalysisReport | undefined>;
  updateAnalysisReport(
    id: string,
    updates: Partial<AnalysisReport>,
    userContext?: UserContext,
  ): Promise<AnalysisReport>;
  getRecentAnalysisReports(limit: number, userContext?: UserContext): Promise<AnalysisReport[]>;

  // User/Session report methods for sidebar
  getUserReports(
    params: {
      userId?: string;
      sessionId?: string;
      limit?: number;
      offset?: number;
      /** History-retention cutoff: only reports created at/after this instant. */
      createdAfter?: Date;
    } & ReportListFilterParams,
  ): Promise<{ reports: AnalysisReport[]; total: number }>;
  deleteReport(id: string, params: { userId?: string; sessionId?: string }): Promise<boolean>;
  transferSessionReportsToUser(sessionId: string, userId: string): Promise<number>;

  // AI Prompts methods
  getAIPrompts(): Promise<AIPrompt[]>;
  getAIPrompt(name: string): Promise<AIPrompt | undefined>;
  createAIPrompt(prompt: InsertAIPrompt): Promise<AIPrompt>;
  updateAIPrompt(id: string, updates: Partial<AIPrompt>): Promise<AIPrompt>;
  deleteAIPrompt(id: string): Promise<void>;

  // App Settings methods
  getAppSetting(id: string): Promise<AppSetting | undefined>;
  getAllAppSettings(): Promise<AppSetting[]>;
  upsertAppSetting(setting: InsertAppSetting): Promise<AppSetting>;

  // Password Reset methods
  createPasswordResetToken(token: InsertPasswordResetToken): Promise<PasswordResetToken>;
  getPasswordResetToken(token: string): Promise<PasswordResetToken | undefined>;
  markPasswordResetTokenAsUsed(token: string): Promise<void>;
  invalidatePasswordResetTokensForUser(userId: string): Promise<void>;
  deleteExpiredPasswordResetTokens(): Promise<void>;

  // Article methods for CMS
  getArticles(params?: {
    category?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ articles: Article[]; total: number }>;
  getArticle(id: string): Promise<Article | undefined>;
  getArticleBySlug(category: string, slug: string): Promise<Article | undefined>;
  getArticleByMetricKey(metricKey: string): Promise<Article | undefined>;
  listHelpMetricKeys(): Promise<string[]>;
  getArticleByDenId(denId: string): Promise<Article | undefined>;
  createArticle(article: InsertArticle): Promise<Article>;
  updateArticle(id: string, updates: UpdateArticle): Promise<Article>;
  deleteArticle(id: string): Promise<void>;
  generateUniqueSlug(baseSlug: string): Promise<string>;
  getPopularArticles(category: string, limit?: number): Promise<Article[]>;
  incrementArticleViewCount(category: string, slug: string): Promise<void>;

  // Blog subcategory (topic) taxonomy — admin-managed
  getBlogSubcategories(): Promise<BlogSubcategory[]>;
  getBlogSubcategory(id: string): Promise<BlogSubcategory | undefined>;
  getBlogSubcategoryBySlug(slug: string): Promise<BlogSubcategory | undefined>;
  createBlogSubcategory(data: InsertBlogSubcategory): Promise<BlogSubcategory>;
  updateBlogSubcategory(
    id: string,
    updates: UpdateBlogSubcategory,
  ): Promise<BlogSubcategory | undefined>;
  deleteBlogSubcategory(id: string): Promise<void>;

  // URL history — returns completed reports for a given URL, scoped to the user/session
  getReportsByUrl(
    url: string,
    userId?: string,
    sessionId?: string,
    createdAfter?: Date,
  ): Promise<AnalysisReport[]>;

  // Security log retention
  deleteOldSecurityLogs(olderThanDays?: number): Promise<number>;

  // Anonymous-scan guardrail + per-user daily-cap override (admin support tool)
  getAnonymousScanCount(fingerprintHash: string): Promise<number>;
  incrementAnonymousScan(fingerprintHash: string): Promise<void>;
  resetAnonymousScan(fingerprintHash: string): Promise<number>;
  setUserScanLimit(userId: string, limit: number): Promise<void>;
  getUserMonthlyScanLimit(userId: string): Promise<number | null>;
  searchUsersByEmail(
    query: string,
    limit: number,
  ): Promise<
    {
      id: string;
      email: string;
      name: string;
      plan: string;
      role: string;
      monthlyScanLimit: number | null;
    }[]
  >;
}

// Columns returned for list views — excludes large text columns not needed in sidebars/tables
const ANALYSIS_REPORT_LIST_COLUMNS = `
  id, user_id, session_id, url, status, error_message,
  final_scores, screenshot_url, content_author,
  content_published_date, content_last_updated_date,
  created_at, updated_at
`;

export class DatabaseStorage implements IStorage {
  // Execute a raw SQL callback with RLS user context set on a dedicated connection.
  // Combines BEGIN + set_config into a single round-trip, reducing from 4 to 2-3.
  private async withRlsContext<T>(
    userContext: UserContext,
    queryFn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      // BEGIN transaction, then set RLS config vars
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

  // User methods
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user || undefined;
  }

  async deleteUser(id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      // app_events only nulls its user_id on delete, which would keep the
      // person's activity trail. Remove it outright. Every other table that
      // holds their data cascades from users (verified against production).
      // security_logs keeps its documented 90-day retention and nulls instead.
      await tx.delete(appEvents).where(eq(appEvents.userId, id));
      const deleted = await tx.delete(users).where(eq(users.id, id)).returning({ id: users.id });
      return deleted.length === 1;
    });
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user || undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user || undefined;
  }

  async getUserByGoogleId(googleId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.googleId, googleId));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values(insertUser).returning();
    return user;
  }

  async createUserWithPassword(userData: RegisterUser & { name: string }): Promise<User> {
    const [user] = await db
      .insert(users)
      .values({
        username: userData.username,
        password: userData.password,
        email: userData.email,
        name: userData.name,
        role: userData.role || 'user',
      })
      .returning();
    return user;
  }

  async updateUser(id: string, updates: Partial<User>): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  // Session methods
  async createSession(session: InsertSession): Promise<Session> {
    const sessionId = randomUUID();
    const [created] = await db
      .insert(sessions)
      .values({ ...session, id: sessionId })
      .returning();
    return created;
  }

  async getSession(token: string): Promise<Session | undefined> {
    const [session] = await db.select().from(sessions).where(eq(sessions.token, token));
    return session || undefined;
  }

  async deleteSession(token: string): Promise<void> {
    await db.delete(sessions).where(eq(sessions.token, token));
  }

  async deleteSessionsByUserId(userId: string): Promise<void> {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async deleteOtherSessions(userId: string, keepToken: string): Promise<void> {
    await db
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.token, keepToken)));
  }

  async revokeApiCredentialsForUser(userId: string): Promise<void> {
    await revokeAllApiKeysForUser(userId);
    await revokeAllOAuthTokensForUser(userId);
  }

  async deleteExpiredSessions(): Promise<void> {
    await db.delete(sessions).where(sql`expires_at < NOW()`);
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
        | 'id'
        | 'userId'
        | 'status'
        | 'errorMessage'
        | 'finalScores'
        | 'url'
        | 'createdAt'
        | 'updatedAt'
      >
    | undefined
  > {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          'SELECT id, user_id, status, error_message, final_scores, url, current_stage, created_at, updated_at FROM analysis_reports WHERE id = $1',
          [id],
        );
        return result.rows[0] ? convertRowToCamelCase(result.rows[0]) : undefined;
      });
    }

    const [report] = await db
      .select({
        id: analysisReports.id,
        userId: analysisReports.userId,
        status: analysisReports.status,
        errorMessage: analysisReports.errorMessage,
        finalScores: analysisReports.finalScores,
        url: analysisReports.url,
        currentStage: analysisReports.currentStage,
        createdAt: analysisReports.createdAt,
        updatedAt: analysisReports.updatedAt,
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
        // Allowlist of updatable columns to prevent column injection
        const ALLOWED_COLUMNS = new Set([
          'url',
          'status',
          'errorMessage',
          'currentStage',
          'finalScores',
          'contentAnalysis',
          'crawlabilityChecks',
          'recommendations',
          'aiAnalysis',
          'fetchedContent',
          'metadata',
        ]);
        const updateFields = Object.keys(updates).filter(
          (key) => key !== 'id' && ALLOWED_COLUMNS.has(key),
        );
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

  async getUserReports(
    params: {
      userId?: string;
      sessionId?: string;
      limit?: number;
      offset?: number;
      createdAfter?: Date;
    } & ReportListFilterParams,
  ): Promise<{ reports: AnalysisReport[]; total: number }> {
    const { userId, sessionId, limit = 20, offset = 0, createdAfter } = params;

    if (!userId && !sessionId) {
      return { reports: [], total: 0 };
    }

    // Build the ownership condition
    let ownerCondition;
    if (userId && sessionId) {
      // For authenticated users, get reports by userId OR sessionId (to include old session reports)
      ownerCondition = or(
        eq(analysisReports.userId, userId),
        eq(analysisReports.sessionId, sessionId),
      );
    } else if (userId) {
      ownerCondition = eq(analysisReports.userId, userId);
    } else if (sessionId) {
      // For unregistered users, only get reports with matching sessionId that don't have a userId
      ownerCondition = and(
        eq(analysisReports.sessionId, sessionId),
        isNull(analysisReports.userId),
      );
    }

    // Apply history-retention cutoff when the plan restricts it (free = 30d),
    // then the caller's own filters (status, since, part of the URL).
    const whereCondition = and(
      ownerCondition,
      createdAfter ? gte(analysisReports.createdAt, createdAfter) : undefined,
      ...reportListFilters(params),
    );

    // Get total count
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
    let ownerCondition: SQL | undefined;
    if (userId) {
      ownerCondition = eq(analysisReports.userId, userId);
    } else if (sessionId) {
      ownerCondition = and(
        eq(analysisReports.sessionId, sessionId),
        isNull(analysisReports.userId),
      );
    }

    const deleted = await db.transaction(async (tx) => {
      const rows = await tx
        .delete(analysisReports)
        .where(and(eq(analysisReports.id, id), ownerCondition))
        .returning({
          id: analysisReports.id,
          userId: analysisReports.userId,
          fromCache: analysisReports.fromCache,
          createdAt: analysisReports.createdAt,
        });
      const row = rows[0];
      if (!row) return false;

      // A fresh scan from today keeps counting toward the daily cap after it
      // is deleted, or deleting would hand the scan back.
      const tombstone = deletedScanTombstoneFor(row);
      if (tombstone) {
        await tx.insert(deletedScanTombstones).values(tombstone);
        await tx
          .delete(deletedScanTombstones)
          .where(
            and(
              eq(deletedScanTombstones.userId, tombstone.userId),
              lt(deletedScanTombstones.scannedAt, startOfUtcDay(new Date())),
            ),
          );
      }
      return true;
    });

    return deleted;
  }

  async transferSessionReportsToUser(sessionId: string, userId: string): Promise<number> {
    const result = await db
      .update(analysisReports)
      .set({ userId, updatedAt: new Date() })
      .where(and(eq(analysisReports.sessionId, sessionId), isNull(analysisReports.userId)))
      .returning({ id: analysisReports.id });

    return result.length;
  }

  // AI Prompts methods
  async getAIPrompts(): Promise<AIPrompt[]> {
    return await db.select().from(aiPrompts);
  }

  async getAIPrompt(name: string): Promise<AIPrompt | undefined> {
    const [prompt] = await db.select().from(aiPrompts).where(eq(aiPrompts.name, name));
    return prompt || undefined;
  }

  async createAIPrompt(prompt: InsertAIPrompt): Promise<AIPrompt> {
    const [created] = await db.insert(aiPrompts).values(prompt).returning();
    return created;
  }

  async updateAIPrompt(id: string, updates: Partial<AIPrompt>): Promise<AIPrompt> {
    // Filter out timestamp fields to avoid conflicts with database auto-generated values
    const { createdAt, updatedAt, ...cleanUpdates } = updates;

    const [updated] = await db
      .update(aiPrompts)
      .set({ ...cleanUpdates, updatedAt: new Date() })
      .where(eq(aiPrompts.id, id))
      .returning();
    return updated;
  }

  async deleteAIPrompt(id: string): Promise<void> {
    await db.delete(aiPrompts).where(eq(aiPrompts.id, id));
  }

  // App Settings methods — durable, file-backed (see services/appSettingsStore).
  async getAppSetting(id: string): Promise<AppSetting | undefined> {
    return appSettingsStore.get(id);
  }

  async getAllAppSettings(): Promise<AppSetting[]> {
    return appSettingsStore.getAll();
  }

  async upsertAppSetting(setting: InsertAppSetting): Promise<AppSetting> {
    return appSettingsStore.upsert(setting);
  }

  // Password Reset methods
  async createPasswordResetToken(tokenData: InsertPasswordResetToken): Promise<PasswordResetToken> {
    const [token] = await db.insert(passwordResetTokens).values(tokenData).returning();
    return token;
  }

  async getPasswordResetToken(token: string): Promise<PasswordResetToken | undefined> {
    const [resetToken] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.token, token));
    return resetToken || undefined;
  }

  async markPasswordResetTokenAsUsed(token: string): Promise<void> {
    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(eq(passwordResetTokens.token, token));
  }

  async invalidatePasswordResetTokensForUser(userId: string): Promise<void> {
    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(and(eq(passwordResetTokens.userId, userId), eq(passwordResetTokens.used, false)));
  }

  async deleteExpiredPasswordResetTokens(): Promise<void> {
    await db.delete(passwordResetTokens).where(sql`${passwordResetTokens.expiresAt} < NOW()`);
  }

  // Article methods for CMS
  async getArticles(params?: {
    category?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ articles: Article[]; total: number }> {
    const { category, status, limit = 20, offset = 0 } = params || {};

    // Build where conditions
    const conditions = [];
    if (category) {
      conditions.push(eq(articles.category, category));
    }
    if (status) {
      conditions.push(eq(articles.status, status));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Get total count
    const countResult = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(articles)
      .where(whereClause);
    const total = countResult[0]?.count || 0;

    // Get paginated articles
    const articleList = await db
      .select()
      .from(articles)
      .where(whereClause)
      .orderBy(desc(articles.createdAt))
      .limit(limit)
      .offset(offset);

    return { articles: articleList, total };
  }

  async getArticle(id: string): Promise<Article | undefined> {
    const [article] = await db.select().from(articles).where(eq(articles.id, id));
    return article || undefined;
  }

  async getArticleBySlug(category: string, slug: string): Promise<Article | undefined> {
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.category, category), eq(articles.slug, slug)));
    return article || undefined;
  }

  async getArticleByMetricKey(metricKey: string): Promise<Article | undefined> {
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.metricKey, metricKey), eq(articles.status, 'published')));
    return article || undefined;
  }

  /**
   * Every metric key that has a published help article behind it.
   *
   * Drives the client's "only show Learn more where an article exists" rule,
   * so it must reflect exactly what GET /api/help/:metricKey would resolve:
   * published only, non-null key. Distinct and sorted so the response body is
   * stable and cacheable.
   */
  async listHelpMetricKeys(): Promise<string[]> {
    const rows = await db
      .select({ metricKey: articles.metricKey })
      .from(articles)
      .where(and(eq(articles.status, 'published'), isNotNull(articles.metricKey)));
    const keys = rows.map((row) => row.metricKey).filter((key): key is string => !!key);
    return Array.from(new Set(keys)).sort();
  }

  /**
   * Find the article a given Den article was published as.
   *
   * The Den → GenReady pipeline stores its own id inside meta_description, a
   * JSON blob of `{ subcategory, tags, denId }`. That is the only durable link
   * back to the Den, so it is also the way to recover when the Den's stored
   * genreadyId has gone stale (article recreated here, fresh uuid).
   *
   * Matched on the serialized `"denId":"<id>"` fragment; denIds are epoch
   * milliseconds, so the pair is unique in practice.
   */
  async getArticleByDenId(denId: string): Promise<Article | undefined> {
    const needle = `%${JSON.stringify({ denId }).slice(1, -1)}%`;
    const [article] = await db
      .select()
      .from(articles)
      .where(sql`${articles.metaDescription} LIKE ${needle}`)
      .orderBy(desc(articles.createdAt))
      .limit(1);
    return article || undefined;
  }

  async createArticle(article: InsertArticle): Promise<Article> {
    const [created] = await db.insert(articles).values(withSanitizedContent(article)).returning();
    return created;
  }

  async updateArticle(id: string, updates: UpdateArticle): Promise<Article> {
    const [updated] = await db
      .update(articles)
      .set({ ...withSanitizedContent(updates), updatedAt: new Date() })
      .where(eq(articles.id, id))
      .returning();
    return updated;
  }

  async deleteArticle(id: string): Promise<void> {
    await db.delete(articles).where(eq(articles.id, id));
  }

  // Blog subcategory (topic) taxonomy — admin-managed
  async getBlogSubcategories(): Promise<BlogSubcategory[]> {
    return await db
      .select()
      .from(blogSubcategories)
      .orderBy(blogSubcategories.sortOrder, blogSubcategories.name);
  }

  async getBlogSubcategory(id: string): Promise<BlogSubcategory | undefined> {
    const [row] = await db.select().from(blogSubcategories).where(eq(blogSubcategories.id, id));
    return row || undefined;
  }

  async getBlogSubcategoryBySlug(slug: string): Promise<BlogSubcategory | undefined> {
    const [row] = await db.select().from(blogSubcategories).where(eq(blogSubcategories.slug, slug));
    return row || undefined;
  }

  async createBlogSubcategory(data: InsertBlogSubcategory): Promise<BlogSubcategory> {
    const [created] = await db.insert(blogSubcategories).values(data).returning();
    return created;
  }

  async updateBlogSubcategory(
    id: string,
    updates: UpdateBlogSubcategory,
  ): Promise<BlogSubcategory | undefined> {
    const [updated] = await db
      .update(blogSubcategories)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(blogSubcategories.id, id))
      .returning();
    return updated || undefined;
  }

  async deleteBlogSubcategory(id: string): Promise<void> {
    // Articles referencing this subcategory are un-tagged via ON DELETE SET NULL.
    await db.delete(blogSubcategories).where(eq(blogSubcategories.id, id));
  }

  async generateUniqueSlug(baseSlug: string): Promise<string> {
    // Normalize the slug
    const slug = baseSlug
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    // Check if slug exists
    const existing = await db
      .select({ slug: articles.slug })
      .from(articles)
      .where(sql`${articles.slug} LIKE ${slug + '%'}`);

    if (existing.length === 0) {
      return slug;
    }

    // Find a unique suffix
    const existingSlugs = new Set(existing.map((a) => a.slug));
    let counter = 1;
    let uniqueSlug = slug;
    while (existingSlugs.has(uniqueSlug)) {
      uniqueSlug = `${slug}-${counter}`;
      counter++;
    }

    return uniqueSlug;
  }

  async getPopularArticles(category: string, limit: number = 6): Promise<Article[]> {
    return await db
      .select()
      .from(articles)
      .where(
        and(
          eq(articles.category, category),
          eq(articles.status, 'published'),
          sql`${articles.viewCount} > 0`,
        ),
      )
      .orderBy(desc(articles.viewCount))
      .limit(limit);
  }

  async incrementArticleViewCount(category: string, slug: string): Promise<void> {
    await db
      .update(articles)
      .set({ viewCount: sql`${articles.viewCount} + 1` })
      .where(
        and(
          eq(articles.category, category),
          eq(articles.slug, slug),
          eq(articles.status, 'published'),
        ),
      );
  }

  async getReportsByUrl(
    url: string,
    userId?: string,
    sessionId?: string,
    createdAfter?: Date,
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

    // NOTE: deliberately excludes the entitlement-gated analysis blobs
    // (deterministicData, llmData, aiPromptResults) — /api/history serves
    // rows to anonymous sessions and free users without going through
    // serializeReportForViewer, and the history UI only reads scores/dates.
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
      .where(
        and(
          eq(analysisReports.url, url),
          eq(analysisReports.status, 'complete'),
          ownerCondition,
          // History-retention cutoff (free = 30d); paid/internal pass no cutoff.
          createdAfter ? gte(analysisReports.createdAt, createdAfter) : undefined,
        ),
      )
      .orderBy(analysisReports.createdAt);

    // Scores are now computed at write-time and backfilled via scripts/backfill-scores.ts.
    // No on-read recomputation needed.
    return reports as unknown as AnalysisReport[];
  }

  async deleteOldSecurityLogs(olderThanDays = 90): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
    const result = await db
      .delete(securityLogs)
      .where(lt(securityLogs.createdAt, cutoff))
      .returning({ id: securityLogs.id });
    return result.length;
  }

  // ── Scan Credit Methods ──────────────────────────────────────────────────

  async getAnonymousScanCount(fingerprintHash: string): Promise<number> {
    // Daily-scoped (abuse guardrail, spec §7): only count scans whose
    // last_scan_at falls within the current UTC day. Stored scan_count is
    // reset on the first scan of a new UTC day via incrementAnonymousScan().
    const [row] = await db
      .select({
        scanCount: anonymousScans.scanCount,
        lastScanAt: anonymousScans.lastScanAt,
      })
      .from(anonymousScans)
      .where(eq(anonymousScans.fingerprintHash, fingerprintHash));
    if (!row) return 0;
    const now = new Date();
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (!row.lastScanAt || row.lastScanAt < dayStart) return 0;
    return row.scanCount ?? 0;
  }

  async incrementAnonymousScan(fingerprintHash: string): Promise<void> {
    // Upsert with daily reset: when the existing row's last_scan_at is
    // before the start of the current UTC day, reset scan_count to 1.
    await db.execute(sql`
      INSERT INTO anonymous_scans (fingerprint_hash, scan_count, last_scan_at)
      VALUES (${fingerprintHash}, 1, NOW())
      ON CONFLICT (fingerprint_hash)
      DO UPDATE SET
        scan_count = CASE
          WHEN anonymous_scans.last_scan_at < date_trunc('day', NOW() AT TIME ZONE 'UTC')
          THEN 1
          ELSE anonymous_scans.scan_count + 1
        END,
        last_scan_at = NOW()
    `);
  }

  async resetAnonymousScan(fingerprintHash: string): Promise<number> {
    // Delete the row for this fingerprint. Returns number of rows removed.
    const result = await db
      .delete(anonymousScans)
      .where(eq(anonymousScans.fingerprintHash, fingerprintHash))
      .returning({ id: anonymousScans.id });
    return result.length;
  }

  async setUserScanLimit(userId: string, limit: number): Promise<void> {
    await db
      .update(users)
      .set({ monthlyScanLimit: limit, updatedAt: new Date() })
      .where(eq(users.id, userId));
  }

  async getUserMonthlyScanLimit(userId: string): Promise<number | null> {
    const [row] = await db
      .select({ monthlyScanLimit: users.monthlyScanLimit })
      .from(users)
      .where(eq(users.id, userId));
    return row?.monthlyScanLimit ?? null;
  }

  async searchUsersByEmail(
    query: string,
    limit: number,
  ): Promise<
    {
      id: string;
      email: string;
      name: string;
      plan: string;
      role: string;
      monthlyScanLimit: number | null;
    }[]
  > {
    const results = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        plan: users.plan,
        role: users.role,
        monthlyScanLimit: users.monthlyScanLimit,
      })
      .from(users)
      .where(sql`${users.email} ILIKE ${'%' + query + '%'}`)
      .limit(limit);
    return results;
  }
}

export const storage = new DatabaseStorage();
