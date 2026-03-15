import { analysisReports, users, sessions, aiPrompts, passwordResetTokens, articles, type AnalysisReport, type InsertAnalysisReport, type User, type InsertUser, type RegisterUser, type Session, type InsertSession, type AIPrompt, type InsertAIPrompt, type AppSetting, type InsertAppSetting, type PasswordResetToken, type InsertPasswordResetToken, type Article, type InsertArticle, type UpdateArticle } from "@shared/schema";
import { calculateDetailedContentScore, calculateTotalAIReadinessScore } from "@shared/scoring";
import { db, pool } from "./db";
import type { PoolClient } from "@neondatabase/serverless";
import { eq, sql, desc, or, and, isNull, lt } from "drizzle-orm";
import { randomUUID } from "crypto";
import { securityLogs } from "@shared/schema";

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
  return rows.map(row => convertRowToCamelCase<T>(row));
}

// User context for RLS
export interface UserContext {
  userId: string;
  role: string;
}

export interface IStorage {
  // User methods
  getUser(id: string): Promise<User | undefined>;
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
  deleteExpiredSessions(): Promise<void>;

  // Analysis report methods with user context for RLS
  createAnalysisReport(report: InsertAnalysisReport, userContext?: UserContext): Promise<AnalysisReport>;
  getAnalysisReportStatus(id: string, userContext?: UserContext): Promise<Pick<AnalysisReport, 'id' | 'status' | 'errorMessage' | 'finalScores' | 'url' | 'createdAt' | 'updatedAt'> | undefined>;
  getAnalysisReport(id: string, userContext?: UserContext): Promise<AnalysisReport | undefined>;
  updateAnalysisReport(id: string, updates: Partial<AnalysisReport>, userContext?: UserContext): Promise<AnalysisReport>;
  getRecentAnalysisReports(limit: number, userContext?: UserContext): Promise<AnalysisReport[]>;
  
  // User/Session report methods for sidebar
  getUserReports(params: { userId?: string; sessionId?: string; limit?: number; offset?: number }): Promise<{ reports: AnalysisReport[]; total: number }>;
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
  getArticles(params?: { category?: string; status?: string; limit?: number; offset?: number }): Promise<{ articles: Article[]; total: number }>;
  getArticle(id: string): Promise<Article | undefined>;
  getArticleBySlug(category: string, slug: string): Promise<Article | undefined>;
  createArticle(article: InsertArticle): Promise<Article>;
  updateArticle(id: string, updates: UpdateArticle): Promise<Article>;
  deleteArticle(id: string): Promise<void>;
  generateUniqueSlug(baseSlug: string): Promise<string>;

  // URL history — returns completed reports for a given URL, scoped to the user/session
  getReportsByUrl(url: string, userId?: string, sessionId?: string): Promise<AnalysisReport[]>;

  // Security log retention
  deleteOldSecurityLogs(olderThanDays?: number): Promise<number>;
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
  // The callback receives the pg PoolClient so that all queries run on the same connection
  // and therefore see the session-level configuration variables.
  private async withRlsContext<T>(
    userContext: UserContext,
    queryFn: (client: PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT set_config($1, $2, false)', ['app.user_id', userContext.userId]);
      await client.query('SELECT set_config($1, $2, false)', ['app.user_role', userContext.role]);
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
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, id));
    return user || undefined;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email));
    return user || undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.username, username));
    return user || undefined;
  }

  async getUserByGoogleId(googleId: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.googleId, googleId));
    return user || undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(insertUser)
      .returning();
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
        role: userData.role || 'user'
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
    const [session] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.token, token));
    return session || undefined;
  }

  async deleteSession(token: string): Promise<void> {
    await db
      .delete(sessions)
      .where(eq(sessions.token, token));
  }

  async deleteSessionsByUserId(userId: string): Promise<void> {
    await db
      .delete(sessions)
      .where(eq(sessions.userId, userId));
  }

  async deleteExpiredSessions(): Promise<void> {
    await db
      .delete(sessions)
      .where(sql`expires_at < NOW()`);
  }

  async createAnalysisReport(report: InsertAnalysisReport, userContext?: UserContext): Promise<AnalysisReport> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          `INSERT INTO analysis_reports (user_id, session_id, url, status)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [report.userId ?? null, report.sessionId ?? null, report.url, 'processing']
        );
        return convertRowToCamelCase<AnalysisReport>(result.rows[0]);
      });
    }

    const [created] = await db
      .insert(analysisReports)
      .values(report)
      .returning();
    return created;
  }

  async getAnalysisReportStatus(id: string, userContext?: UserContext): Promise<Pick<AnalysisReport, 'id' | 'status' | 'errorMessage' | 'finalScores' | 'url' | 'createdAt' | 'updatedAt'> | undefined> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          'SELECT id, status, error_message, final_scores, url, current_stage, created_at, updated_at FROM analysis_reports WHERE id = $1',
          [id]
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
      })
      .from(analysisReports)
      .where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async getAnalysisReport(id: string, userContext?: UserContext): Promise<AnalysisReport | undefined> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const result = await client.query(
          'SELECT * FROM analysis_reports WHERE id = $1',
          [id]
        );
        return result.rows[0] ? convertRowToCamelCase<AnalysisReport>(result.rows[0]) : undefined;
      });
    }

    const [report] = await db
      .select()
      .from(analysisReports)
      .where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async updateAnalysisReport(id: string, updates: Partial<AnalysisReport>, userContext?: UserContext): Promise<AnalysisReport> {
    if (userContext) {
      return this.withRlsContext(userContext, async (client) => {
        const updateFields = Object.keys(updates).filter(key => key !== 'id');
        const setClause = updateFields.map((field, index) => `${field} = $${index + 2}`).join(', ');
        const values = [id, ...updateFields.map(field => (updates as any)[field])];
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
          [limit]
        );
        return convertRowsToCamelCase<AnalysisReport>(result.rows);
      });
    }

    return await db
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
      .limit(limit) as unknown as AnalysisReport[];
  }

  async getUserReports(params: { userId?: string; sessionId?: string; limit?: number; offset?: number }): Promise<{ reports: AnalysisReport[]; total: number }> {
    const { userId, sessionId, limit = 20, offset = 0 } = params;
    
    if (!userId && !sessionId) {
      return { reports: [], total: 0 };
    }

    // Build the where condition
    let whereCondition;
    if (userId && sessionId) {
      // For authenticated users, get reports by userId OR sessionId (to include old session reports)
      whereCondition = or(
        eq(analysisReports.userId, userId),
        eq(analysisReports.sessionId, sessionId)
      );
    } else if (userId) {
      whereCondition = eq(analysisReports.userId, userId);
    } else if (sessionId) {
      // For unregistered users, only get reports with matching sessionId that don't have a userId
      whereCondition = and(
        eq(analysisReports.sessionId, sessionId),
        isNull(analysisReports.userId)
      );
    }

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

  async deleteReport(id: string, params: { userId?: string; sessionId?: string }): Promise<boolean> {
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
        isNull(analysisReports.userId)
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
      .where(and(
        eq(analysisReports.sessionId, sessionId),
        isNull(analysisReports.userId)
      ))
      .returning({ id: analysisReports.id });

    return result.length;
  }

  // AI Prompts methods
  async getAIPrompts(): Promise<AIPrompt[]> {
    return await db.select().from(aiPrompts);
  }

  async getAIPrompt(name: string): Promise<AIPrompt | undefined> {
    const [prompt] = await db
      .select()
      .from(aiPrompts)
      .where(eq(aiPrompts.name, name));
    return prompt || undefined;
  }

  async createAIPrompt(prompt: InsertAIPrompt): Promise<AIPrompt> {
    const [created] = await db
      .insert(aiPrompts)
      .values(prompt)
      .returning();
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
    await db
      .delete(aiPrompts)
      .where(eq(aiPrompts.id, id));
  }

  // App Settings methods — in-memory only (app_settings table dropped; config from .env)
  private _appSettings: Map<string, AppSetting> = new Map();

  async getAppSetting(id: string): Promise<AppSetting | undefined> {
    return this._appSettings.get(id);
  }

  async getAllAppSettings(): Promise<AppSetting[]> {
    return Array.from(this._appSettings.values());
  }

  async upsertAppSetting(setting: InsertAppSetting): Promise<AppSetting> {
    const now = new Date();
    const existing = this._appSettings.get(setting.id);
    const updated: AppSetting = {
      id: setting.id,
      value: setting.value,
      description: setting.description ?? existing?.description ?? null,
      updatedAt: now
    };
    this._appSettings.set(setting.id, updated);
    return updated;
  }

  // Password Reset methods
  async createPasswordResetToken(tokenData: InsertPasswordResetToken): Promise<PasswordResetToken> {
    const [token] = await db
      .insert(passwordResetTokens)
      .values(tokenData)
      .returning();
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
      .where(and(
        eq(passwordResetTokens.userId, userId),
        eq(passwordResetTokens.used, false)
      ));
  }

  async deleteExpiredPasswordResetTokens(): Promise<void> {
    await db
      .delete(passwordResetTokens)
      .where(sql`${passwordResetTokens.expiresAt} < NOW()`);
  }

  // Article methods for CMS
  async getArticles(params?: { category?: string; status?: string; limit?: number; offset?: number }): Promise<{ articles: Article[]; total: number }> {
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
    const [article] = await db
      .select()
      .from(articles)
      .where(eq(articles.id, id));
    return article || undefined;
  }

  async getArticleBySlug(category: string, slug: string): Promise<Article | undefined> {
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.category, category), eq(articles.slug, slug)));
    return article || undefined;
  }

  async createArticle(article: InsertArticle): Promise<Article> {
    const [created] = await db
      .insert(articles)
      .values(article)
      .returning();
    return created;
  }

  async updateArticle(id: string, updates: UpdateArticle): Promise<Article> {
    const [updated] = await db
      .update(articles)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(articles.id, id))
      .returning();
    return updated;
  }

  async deleteArticle(id: string): Promise<void> {
    await db
      .delete(articles)
      .where(eq(articles.id, id));
  }

  async generateUniqueSlug(baseSlug: string): Promise<string> {
    // Normalize the slug
    let slug = baseSlug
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
    const existingSlugs = new Set(existing.map(a => a.slug));
    let counter = 1;
    let uniqueSlug = slug;
    while (existingSlugs.has(uniqueSlug)) {
      uniqueSlug = `${slug}-${counter}`;
      counter++;
    }
    
    return uniqueSlug;
  }

  async getReportsByUrl(url: string, userId?: string, sessionId?: string): Promise<AnalysisReport[]> {
    if (!userId && !sessionId) {
      return [];
    }

    let ownerCondition;
    if (userId) {
      ownerCondition = eq(analysisReports.userId, userId);
    } else {
      ownerCondition = and(
        eq(analysisReports.sessionId, sessionId!),
        isNull(analysisReports.userId)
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
      .where(and(
        eq(analysisReports.url, url),
        eq(analysisReports.status, 'complete'),
        ownerCondition
      ))
      .orderBy(analysisReports.createdAt);

    // Patch content_score from the deterministic scoring formula so the Score
    // History chart always matches what the report page shows — including for
    // older reports that stored content_score: 0 when LLM analysis was disabled.
    const patched = (reports as unknown as AnalysisReport[]).map((r) => {
      const scores = (r.finalScores as any) || {};

      // Determine if this report needs any score backfill.
      // Conditions:
      //  - overall missing or 0 (old field was overall_score, or unified scoring wasn't applied)
      //  - content_score missing or 0 (LLM was disabled when analyzed)
      const needsOverall  = scores.overall == null || scores.overall === 0;
      const needsContent  = scores.content_score == null || scores.content_score === 0;

      // If scores look fully populated, also migrate legacy overall_score → overall
      const hasLegacyOverall = scores.overall_score != null && scores.overall == null;

      if (!needsOverall && !needsContent && !hasLegacyOverall) return r;

      try {
        const reportForScoring = {
          url: r.url,
          deterministicData: r.deterministicData,
          aiPromptResults: r.aiPromptResults,
          contentAuthor: r.contentAuthor,
          contentPublishedDate: r.contentPublishedDate,
          contentLastUpdatedDate: r.contentLastUpdatedDate,
          llmData: r.llmData,
        };
        const patchedScores = { ...scores };
        if (needsContent) {
          patchedScores.content_score = Math.round(calculateDetailedContentScore(reportForScoring).overall * 10 * 10) / 10;
        }
        if (needsOverall) {
          patchedScores.overall = calculateTotalAIReadinessScore(reportForScoring);
        }
        if (hasLegacyOverall) {
          patchedScores.overall = scores.overall_score;
        }
        return { ...r, finalScores: patchedScores };
      } catch {
        return r;
      }
    });

    return patched;
  }

  async deleteOldSecurityLogs(olderThanDays = 90): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
    const result = await db
      .delete(securityLogs)
      .where(lt(securityLogs.createdAt, cutoff))
      .returning({ id: securityLogs.id });
    return result.length;
  }
}

export const storage = new DatabaseStorage();