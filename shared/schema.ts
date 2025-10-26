import { sql } from "drizzle-orm";
import { pgTable, text, varchar, jsonb, timestamp, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const analysisReports = pgTable("analysis_reports", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }), // User who owns this report
  url: text("url").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("processing"),
  deterministicData: jsonb("deterministic_data"),
  llmData: jsonb("llm_data"),
  finalScores: jsonb("final_scores"),
  extractedText: text("extracted_text"), // Store the extracted text for readability analysis
  markdownContent: text("markdown_content"), // Store HTML converted to markdown
  screenshotData: text("screenshot_data"), // Store screenshot as base64 data URL
  aiPromptResults: jsonb("ai_prompt_results"), // Store results from AI prompts
  aiPromptPositions: jsonb("ai_prompt_positions"), // Store display positions for AI prompt results
  cleanedHtml: text("cleaned_html"), // Store cleaned HTML from Readability
  readabilityMarkdown: text("readability_markdown"), // Store markdown converted from Readability's cleaned HTML
  contentAuthor: text("content_author"), // Store article author extracted by Readability
  contentPublishedDate: text("content_published_date"), // Store article publish date
  contentLastUpdatedDate: text("content_last_updated_date"), // Store article last updated date
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertAnalysisReportSchema = createInsertSchema(analysisReports).pick({
  userId: true,
  url: true,
});

export type InsertAnalysisReport = z.infer<typeof insertAnalysisReportSchema>;
export type AnalysisReport = typeof analysisReports.$inferSelect;

// User schema supporting both username/password and Google OAuth authentication
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").unique(), // For username/password auth
  password: text("password"), // Hashed password for username/password auth
  googleId: text("google_id").unique(), // For Google OAuth
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  avatar: text("avatar"),
  role: varchar("role", { length: 20 }).notNull().default("user"), // user, admin
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  googleId: true,
  email: true,
  name: true,
  avatar: true,
  role: true,
});

// Schema for username/password registration with strong password requirements
export const registerUserSchema = z.object({
  username: z.string()
    .min(3, "Username must be at least 3 characters")
    .max(30, "Username cannot exceed 30 characters")
    .regex(/^[a-zA-Z0-9_-]+$/, "Username can only contain letters, numbers, hyphens and underscores"),
  password: z.string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password cannot exceed 128 characters")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one number")
    .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character")
    .refine((password) => {
      // Check for common weak passwords
      const commonWeakPasswords = ['password', '12345678', 'qwerty', 'abc123', 'password123'];
      return !commonWeakPasswords.some(weak => password.toLowerCase().includes(weak));
    }, "Password is too common. Please choose a stronger password"),
  email: z.string()
    .email("Invalid email address")
    .toLowerCase()
    .max(255, "Email cannot exceed 255 characters"),
  role: z.string().optional(),
});

// Schema for login
export const loginUserSchema = z.object({
  username: z.string().min(1, "Username is required"),
  password: z.string().min(1, "Password is required"),
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type RegisterUser = z.infer<typeof registerUserSchema>;
export type LoginUser = z.infer<typeof loginUserSchema>;
export type User = typeof users.$inferSelect;

// Sessions table for authentication
export const sessions = pgTable("sessions", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertSessionSchema = createInsertSchema(sessions).pick({
  userId: true,
  token: true,
  expiresAt: true,
});

export type InsertSession = z.infer<typeof insertSessionSchema>;
export type Session = typeof sessions.$inferSelect;

// Content management schema for admin panel
export const contentConfig = pgTable("content_config", {
  id: varchar("id").primaryKey(),
  pageName: text("page_name").notNull(),
  sectionKey: text("section_key").notNull(),
  content: text("content").notNull(),
  contentType: varchar("content_type", { length: 50 }).notNull().default("text"), // text, heading, subheading, description
  updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertContentConfigSchema = createInsertSchema(contentConfig).pick({
  id: true,
  pageName: true,
  sectionKey: true,
  content: true,
  contentType: true,
});

export type InsertContentConfig = z.infer<typeof insertContentConfigSchema>;
export type ContentConfig = typeof contentConfig.$inferSelect;

// AI Analysis Prompts schema for different types of AI analysis
export const aiPrompts = pgTable("ai_prompts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // e.g., "semantic_summary", "technical_analysis", etc.
  description: text("description").notNull(), // Description of what this prompt does
  prompt: text("prompt").notNull(), // The actual prompt template
  isActive: varchar("is_active", { length: 10 }).notNull().default("true"), // active/inactive
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertAIPromptSchema = createInsertSchema(aiPrompts).pick({
  name: true,
  description: true,
  prompt: true,
  isActive: true,
});

export type InsertAIPrompt = z.infer<typeof insertAIPromptSchema>;
export type AIPrompt = typeof aiPrompts.$inferSelect;

// Schema for analysis results, including detected schemas
export const analysisResults = pgTable("analysis_results", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  reportId: uuid("report_id").notNull().references(() => analysisReports.id, { onDelete: "cascade" }),
  detectedSchemas: jsonb("detected_schemas"),
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertAnalysisResultSchema = createInsertSchema(analysisResults).pick({
  reportId: true,
  detectedSchemas: true,
});

export type InsertAnalysisResult = z.infer<typeof insertAnalysisResultSchema>;
export type AnalysisResult = typeof analysisResults.$inferSelect;

// Application settings schema for admin-configurable settings
export const appSettings = pgTable("app_settings", {
  id: varchar("id").primaryKey(), // Setting key, e.g., "authority_scores_enabled"
  value: text("value").notNull(), // Setting value (stored as string, parsed as needed)
  description: text("description"), // Description of what this setting does
  updatedAt: timestamp("updated_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertAppSettingSchema = createInsertSchema(appSettings).pick({
  id: true,
  value: true,
  description: true,
});

export type InsertAppSetting = z.infer<typeof insertAppSettingSchema>;
export type AppSetting = typeof appSettings.$inferSelect;

// Password reset tokens schema
export const passwordResetTokens = pgTable("password_reset_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  used: varchar("used", { length: 10 }).notNull().default("false"),
  createdAt: timestamp("created_at", { withTimezone: true }).default(sql`NOW()`)
});

export const insertPasswordResetTokenSchema = createInsertSchema(passwordResetTokens).pick({
  userId: true,
  token: true,
  expiresAt: true,
});

export const requestPasswordResetSchema = z.object({
  email: z.string().email("Invalid email address"),
  turnstileToken: z.string().min(1, "CAPTCHA verification required"),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Reset token is required"),
  password: z.string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password cannot exceed 128 characters")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one number")
    .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character"),
  turnstileToken: z.string().min(1, "CAPTCHA verification required"),
});

export type InsertPasswordResetToken = z.infer<typeof insertPasswordResetTokenSchema>;
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type RequestPasswordReset = z.infer<typeof requestPasswordResetSchema>;
export type ResetPassword = z.infer<typeof resetPasswordSchema>;