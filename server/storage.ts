import { analysisReports, contentConfig, users, sessions, aiPrompts, layoutConfig, type AnalysisReport, type InsertAnalysisReport, type User, type InsertUser, type RegisterUser, type ContentConfig, type InsertContentConfig, type Session, type InsertSession, type AIPrompt, type InsertAIPrompt, type LayoutConfig, type InsertLayoutConfig } from "@shared/schema";
import { db } from "./db";
import { eq, sql, desc } from "drizzle-orm";
import { randomUUID } from "crypto";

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
  
  // Analysis report methods
  createAnalysisReport(report: InsertAnalysisReport): Promise<AnalysisReport>;
  getAnalysisReport(id: string): Promise<AnalysisReport | undefined>;
  updateAnalysisReport(id: string, updates: Partial<AnalysisReport>): Promise<AnalysisReport>;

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
  
  // Layout configuration methods
  getLayoutConfig(): Promise<LayoutConfig | undefined>;
  saveLayoutConfig(config: InsertLayoutConfig): Promise<LayoutConfig>;
}

export class DatabaseStorage implements IStorage {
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

  async createAnalysisReport(report: InsertAnalysisReport): Promise<AnalysisReport> {
    const [created] = await db
      .insert(analysisReports)
      .values(report)
      .returning();
    return created;
  }

  async getAnalysisReport(id: string): Promise<AnalysisReport | undefined> {
    const [report] = await db
      .select()
      .from(analysisReports)
      .where(eq(analysisReports.id, id));
    return report || undefined;
  }

  async updateAnalysisReport(id: string, updates: Partial<AnalysisReport>): Promise<AnalysisReport> {
    const [updated] = await db
      .update(analysisReports)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(analysisReports.id, id))
      .returning();
    return updated;
  }

  async getRecentAnalysisReports(limit = 20): Promise<AnalysisReport[]> {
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
    const [updated] = await db
      .update(aiPrompts)
      .set({ ...updates, updatedAt: new Date() })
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
  async getLayoutConfig(): Promise<LayoutConfig | undefined> {
    const [config] = await db
      .select()
      .from(layoutConfig)
      .orderBy(desc(layoutConfig.updatedAt))
      .limit(1);
    return config || undefined;
  }

  async saveLayoutConfig(config: InsertLayoutConfig): Promise<LayoutConfig> {
    // Delete existing configurations first to maintain single config
    await db.delete(layoutConfig);
    
    const [saved] = await db
      .insert(layoutConfig)
      .values(config)
      .returning();
    return saved;
  }
}

export const storage = new DatabaseStorage();
