import { analysisReports, contentConfig, type AnalysisReport, type InsertAnalysisReport, type User, type InsertUser, type ContentConfig, type InsertContentConfig } from "@shared/schema";
import { db } from "./db";
import { eq } from "drizzle-orm";
import { randomUUID } from "crypto";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  
  // Analysis report methods
  createAnalysisReport(report: InsertAnalysisReport): Promise<AnalysisReport>;
  getAnalysisReport(id: string): Promise<AnalysisReport | undefined>;
  updateAnalysisReport(id: string, updates: Partial<AnalysisReport>): Promise<AnalysisReport>;

  // Content config methods
  getContentConfig(pageName?: string): Promise<ContentConfig[]>;
  upsertContentConfig(config: InsertContentConfig): Promise<ContentConfig>;
  deleteContentConfig(id: string): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | undefined> {
    // This method is not used in the current implementation
    return undefined;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    // Implementation would go here if needed
    return undefined;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    // Implementation would go here if needed
    throw new Error("Not implemented");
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
}

export const storage = new DatabaseStorage();
