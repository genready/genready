import { analysisReports, type AnalysisReport, type InsertAnalysisReport, type User, type InsertUser } from "@shared/schema";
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
}

export class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(analysisReports).where(eq(analysisReports.id, id));
    return user || undefined;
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
}

export const storage = new DatabaseStorage();
