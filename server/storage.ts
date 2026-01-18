import { analysisReports, contentConfig, users, sessions, aiPrompts, appSettings, passwordResetTokens, articles, type AnalysisReport, type InsertAnalysisReport, type User, type InsertUser, type RegisterUser, type ContentConfig, type InsertContentConfig, type Session, type InsertSession, type AIPrompt, type InsertAIPrompt, type AppSetting, type InsertAppSetting, type PasswordResetToken, type InsertPasswordResetToken, type Article, type InsertArticle, type UpdateArticle } from "@shared/schema";
import { db, pool } from "./db";
import { eq, sql, desc, or, and, isNull } from "drizzle-orm";
import { randomUUID } from "crypto";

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
  deleteExpiredSessions(): Promise<void>;

  // Analysis report methods with user context for RLS
  createAnalysisReport(report: InsertAnalysisReport, userContext?: UserContext): Promise<AnalysisReport>;
  getAnalysisReport(id: string, userContext?: UserContext): Promise<AnalysisReport | undefined>;
  updateAnalysisReport(id: string, updates: Partial<AnalysisReport>, userContext?: UserContext): Promise<AnalysisReport>;
  getRecentAnalysisReports(limit: number, userContext?: UserContext): Promise<AnalysisReport[]>;
  
  // User/Session report methods for sidebar
  getUserReports(params: { userId?: string; sessionId?: string; limit?: number; offset?: number }): Promise<{ reports: AnalysisReport[]; total: number }>;
  deleteReport(id: string, params: { userId?: string; sessionId?: string }): Promise<boolean>;
  transferSessionReportsToUser(sessionId: string, userId: string): Promise<number>;

  // Content config methods
  getContentConfig(pageName?: string): Promise<ContentConfig[]>;
  upsertContentConfig(config: InsertContentConfig): Promise<ContentConfig>;
  deleteContentConfig(id: string): Promise<void>;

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
  deleteExpiredPasswordResetTokens(): Promise<void>;

  // Article methods for CMS
  getArticles(params?: { category?: string; status?: string; limit?: number; offset?: number }): Promise<{ articles: Article[]; total: number }>;
  getArticle(id: string): Promise<Article | undefined>;
  getArticleBySlug(category: string, slug: string): Promise<Article | undefined>;
  createArticle(article: InsertArticle): Promise<Article>;
  updateArticle(id: string, updates: UpdateArticle): Promise<Article>;
  deleteArticle(id: string): Promise<void>;
  generateUniqueSlug(baseSlug: string): Promise<string>;
}

export class DatabaseStorage implements IStorage {
  // Helper method to execute query with user context for RLS
  private async executeWithContext<T>(
    userContext: UserContext | undefined,
    queryFn: () => Promise<T>
  ): Promise<T> {
    if (!userContext) {
      // If no context, execute without setting context (for public access)
      return await queryFn();
    }
    
    // Get a connection from the pool
    const client = await pool.connect();
    try {
      // Set the user context for this transaction
      await client.query('SELECT set_current_user_context($1, $2)', [userContext.userId, userContext.role]);
      
      // Execute the query function within this context
      // Note: We need to ensure the query runs on the same connection
      const result = await queryFn();
      
      // Reset the context after the query
      await client.query('RESET ALL');
      
      client.release();
      return result;
    } catch (error) {
      client.release();
      throw error;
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

  async deleteExpiredSessions(): Promise<void> {
    await db
      .delete(sessions)
      .where(sql`expires_at < NOW()`);
  }

  async createAnalysisReport(report: InsertAnalysisReport, userContext?: UserContext): Promise<AnalysisReport> {
    // For operations that need RLS, we must use raw SQL with the same connection
    if (userContext) {
      const client = await pool.connect();
      try {
        // Start a transaction to ensure context is maintained
        await client.query('BEGIN');
        
        // Set the user context for this transaction
        await client.query('SELECT set_config($1, $2, false)', ['app.user_id', userContext.userId]);
        await client.query('SELECT set_config($1, $2, false)', ['app.user_role', userContext.role]);
        
        // Execute the insert using raw SQL within the transaction
        const result = await client.query(
          `INSERT INTO analysis_reports (user_id, url, status) 
           VALUES ($1, $2, $3) 
           RETURNING *`,
          [report.userId, report.url, 'processing']
        );
        
        // Commit the transaction
        await client.query('COMMIT');
        
        client.release();
        // Convert snake_case to camelCase to match Drizzle ORM output
        return convertRowToCamelCase<AnalysisReport>(result.rows[0]);
      } catch (error) {
        await client.query('ROLLBACK');
        client.release();
        throw error;
      }
    }
    
    // For non-RLS operations, use Drizzle normally
    const [created] = await db
      .insert(analysisReports)
      .values(report)
      .returning();
    return created;
  }

  async getAnalysisReport(id: string, userContext?: UserContext): Promise<AnalysisReport | undefined> {
    if (userContext) {
      const client = await pool.connect();
      try {
        // Start a transaction to ensure context is maintained
        await client.query('BEGIN');
        
        // Set the user context for this transaction
        await client.query('SELECT set_config($1, $2, false)', ['app.user_id', userContext.userId]);
        await client.query('SELECT set_config($1, $2, false)', ['app.user_role', userContext.role]);
        
        // Execute the select using raw SQL within the transaction
        const result = await client.query(
          'SELECT * FROM analysis_reports WHERE id = $1',
          [id]
        );
        
        // Commit the transaction
        await client.query('COMMIT');
        
        client.release();
        // Convert snake_case to camelCase to match Drizzle ORM output
        return result.rows[0] ? convertRowToCamelCase<AnalysisReport>(result.rows[0]) : undefined;
      } catch (error) {
        await client.query('ROLLBACK');
        client.release();
        throw error;
      }
    }
    
    // For non-RLS operations, use Drizzle normally
    const [report] = await db
      .select()
      .from(analysisReports)
      .where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async updateAnalysisReport(id: string, updates: Partial<AnalysisReport>, userContext?: UserContext): Promise<AnalysisReport> {
    if (userContext) {
      const client = await pool.connect();
      try {
        // Start a transaction to ensure context is maintained
        await client.query('BEGIN');
        
        // Set the user context for this transaction
        await client.query('SELECT set_config($1, $2, false)', ['app.user_id', userContext.userId]);
        await client.query('SELECT set_config($1, $2, false)', ['app.user_role', userContext.role]);
        
        // Build update query dynamically
        const updateFields = Object.keys(updates).filter(key => key !== 'id');
        const setClause = updateFields.map((field, index) => `${field} = $${index + 2}`).join(', ');
        const values = [id, ...updateFields.map(field => (updates as any)[field])];
        
        // Add updatedAt
        const query = `UPDATE analysis_reports SET ${setClause}, updated_at = NOW() WHERE id = $1 RETURNING *`;
        
        const result = await client.query(query, values);
        
        // Commit the transaction
        await client.query('COMMIT');
        
        client.release();
        
        if (result.rows.length === 0) {
          throw new Error('Report not found or access denied');
        }
        
        // Convert snake_case to camelCase to match Drizzle ORM output
        return convertRowToCamelCase<AnalysisReport>(result.rows[0]);
      } catch (error) {
        await client.query('ROLLBACK');
        client.release();
        throw error;
      }
    }
    
    // For non-RLS operations, use Drizzle normally
    const [updated] = await db
      .update(analysisReports)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(analysisReports.id, id))
      .returning();
    return updated;
  }

  async getRecentAnalysisReports(limit = 20, userContext?: UserContext): Promise<AnalysisReport[]> {
    if (userContext) {
      const client = await pool.connect();
      try {
        // Start a transaction to ensure context is maintained
        await client.query('BEGIN');
        
        // Set the user context for this transaction
        await client.query('SELECT set_config($1, $2, false)', ['app.user_id', userContext.userId]);
        await client.query('SELECT set_config($1, $2, false)', ['app.user_role', userContext.role]);
        
        // Execute the select using raw SQL within the transaction
        const result = await client.query(
          'SELECT * FROM analysis_reports ORDER BY created_at DESC LIMIT $1',
          [limit]
        );
        
        // Commit the transaction
        await client.query('COMMIT');
        
        client.release();
        // Convert snake_case to camelCase to match Drizzle ORM output
        return convertRowsToCamelCase<AnalysisReport>(result.rows);
      } catch (error) {
        await client.query('ROLLBACK');
        client.release();
        throw error;
      }
    }
    
    // For non-RLS operations, use Drizzle normally
    return await db
      .select()
      .from(analysisReports)
      .orderBy(desc(analysisReports.createdAt))
      .limit(limit);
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

    // Get paginated reports
    const reports = await db
      .select()
      .from(analysisReports)
      .where(whereCondition)
      .orderBy(desc(analysisReports.createdAt))
      .limit(limit)
      .offset(offset);

    return { reports, total };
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

  async getContentConfig(pageName?: string): Promise<ContentConfig[]> {
    if (pageName) {
      return await db
        .select()
        .from(contentConfig)
        .where(eq(contentConfig.pageName, pageName));
    }
    return await db.select().from(contentConfig);
  }

  async upsertContentConfig(config: InsertContentConfig): Promise<ContentConfig> {
    const [upserted] = await db
      .insert(contentConfig)
      .values({ ...config, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: contentConfig.id,
        set: {
          content: config.content,
          contentType: config.contentType,
          updatedAt: new Date()
        }
      })
      .returning();
    return upserted;
  }

  async deleteContentConfig(id: string): Promise<void> {
    await db
      .delete(contentConfig)
      .where(eq(contentConfig.id, id));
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

  // App Settings methods
  async getAppSetting(id: string): Promise<AppSetting | undefined> {
    const [setting] = await db
      .select()
      .from(appSettings)
      .where(eq(appSettings.id, id));
    return setting || undefined;
  }

  async getAllAppSettings(): Promise<AppSetting[]> {
    return await db.select().from(appSettings);
  }

  async upsertAppSetting(setting: InsertAppSetting): Promise<AppSetting> {
    const [upserted] = await db
      .insert(appSettings)
      .values({ ...setting, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: appSettings.id,
        set: {
          value: setting.value,
          description: setting.description,
          updatedAt: new Date()
        }
      })
      .returning();
    return upserted;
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
      .set({ used: "true" })
      .where(eq(passwordResetTokens.token, token));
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
}

export const storage = new DatabaseStorage();