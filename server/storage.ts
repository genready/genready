import { analysisReports, contentConfig, users, sessions, aiPrompts, type AnalysisReport, type InsertAnalysisReport, type User, type InsertUser, type RegisterUser, type ContentConfig, type InsertContentConfig, type Session, type InsertSession, type AIPrompt, type InsertAIPrompt } from "@shared/schema";
import { db, pool } from "./db";
import { eq, sql, desc } from "drizzle-orm";
import { randomUUID } from "crypto";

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

}

export class DatabaseStorage implements IStorage {
  // Helper method to set user context for RLS
  private async setUserContext(userContext?: UserContext): Promise<void> {
    if (userContext) {
      const client = await pool.connect();
      try {
        await client.query('SELECT set_current_user_context($1, $2)', [userContext.userId, userContext.role]);
        client.release();
      } catch (error) {
        client.release();
        throw error;
      }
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
    await this.setUserContext(userContext);
    const [created] = await db
      .insert(analysisReports)
      .values(report)
      .returning();
    return created;
  }

  async getAnalysisReport(id: string, userContext?: UserContext): Promise<AnalysisReport | undefined> {
    await this.setUserContext(userContext);
    const [report] = await db
      .select()
      .from(analysisReports)
      .where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async updateAnalysisReport(id: string, updates: Partial<AnalysisReport>, userContext?: UserContext): Promise<AnalysisReport> {
    await this.setUserContext(userContext);
    const [updated] = await db
      .update(analysisReports)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(analysisReports.id, id))
      .returning();
    return updated;
  }

  async getRecentAnalysisReports(limit = 20, userContext?: UserContext): Promise<AnalysisReport[]> {
    await this.setUserContext(userContext);
    return await db
      .select()
      .from(analysisReports)
      .orderBy(desc(analysisReports.createdAt))
      .limit(limit);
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

  // Layout configuration methods
}

export const storage = new DatabaseStorage();