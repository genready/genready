import { sql } from "drizzle-orm";
import { pgTable, text, varchar, uuid, timestamp, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// AI Analysis Prompts schema for different types of AI analysis
export const aiPrompts = pgTable("ai_prompts", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name", { length: 100 }).notNull().unique(), // e.g., "semantic_summary", "technical_analysis", etc.
  description: text("description").notNull(), // Description of what this prompt does
  prompt: text("prompt").notNull(), // The actual prompt template
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`NOW()`)
});

export const insertAIPromptSchema = createInsertSchema(aiPrompts).pick({
  name: true,
  description: true,
  prompt: true,
  isActive: true,
});

export type InsertAIPrompt = z.infer<typeof insertAIPromptSchema>;
export type AIPrompt = typeof aiPrompts.$inferSelect;

// Application settings - in-memory only (table dropped; config from .env)
export type AppSetting = {
  id: string;
  value: string;
  description: string | null;
  updatedAt: Date | null;
};
export type InsertAppSetting = {
  id: string;
  value: string;
  description?: string | null;
};
