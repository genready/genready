import { sql } from "drizzle-orm";
import { pgTable, text, varchar, uuid, jsonb, timestamp, index, boolean, integer, smallint } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "./auth";

// Security: IP blocking table for tracking violations and blocks
export const ipBlocks = pgTable("ip_blocks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  ipAddress: varchar("ip_address", { length: 45 }).notNull().unique(), // Supports IPv6
  isBlocked: boolean("is_blocked").notNull().default(false),
  violations: jsonb("violations").default(sql`'[]'::jsonb`),
  firstViolationAt: timestamp("first_violation_at", { withTimezone: true }),
  lastViolationAt: timestamp("last_violation_at", { withTimezone: true }),
  blockedAt: timestamp("blocked_at", { withTimezone: true }),
  blockedUntil: timestamp("blocked_until", { withTimezone: true }),
  blockedReason: text("blocked_reason"),
  violationCount: integer("violation_count").notNull().default(0),
  severity: varchar("severity", { length: 20 }).default("low"), // low, medium, high, critical
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`NOW()`)
}, (table) => [
  index("idx_ip_blocks_is_blocked").on(table.isBlocked),
  index("idx_ip_blocks_last_violation_at").on(table.lastViolationAt),
]);

export const insertIpBlockSchema = createInsertSchema(ipBlocks).pick({
  ipAddress: true,
  isBlocked: true,
  violations: true,
  blockedReason: true,
  blockedUntil: true,
  severity: true,
  notes: true,
});

export type InsertIpBlock = z.infer<typeof insertIpBlockSchema>;
export type IpBlock = typeof ipBlocks.$inferSelect;

// Security: Event logging table for comprehensive security monitoring
export const securityLogs = pgTable("security_logs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  eventType: varchar("event_type", { length: 50 }).notNull(), // login_failure, sql_injection, xss_attempt, rate_limit, etc.
  severity: varchar("severity", { length: 20 }).notNull(), // info, warning, error, critical
  ipAddress: varchar("ip_address", { length: 45 }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  userAgent: text("user_agent"),
  requestMethod: varchar("request_method", { length: 10 }),
  requestPath: text("request_path"),
  requestBody: jsonb("request_body"), // Sanitized request body
  requestHeaders: jsonb("request_headers"), // Sanitized headers
  responseStatus: smallint("response_status"),
  errorMessage: text("error_message"),
  metadata: jsonb("metadata"), // Additional context
  attackPattern: text("attack_pattern"), // Detected attack pattern
  threatScore: integer("threat_score"),
  isResolved: boolean("is_resolved").notNull().default(false),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`NOW()`)
}, (table) => [
  index("idx_security_logs_event_type").on(table.eventType),
  index("idx_security_logs_severity").on(table.severity),
  index("idx_security_logs_ip_address").on(table.ipAddress),
  index("idx_security_logs_created_at").on(table.createdAt),
  index("idx_security_logs_user_id").on(table.userId),
  index("idx_security_logs_is_resolved").on(table.isResolved),
  index("idx_security_logs_severity_created_at").on(table.severity, table.createdAt),
]);

export const insertSecurityLogSchema = createInsertSchema(securityLogs).pick({
  eventType: true,
  severity: true,
  ipAddress: true,
  userId: true,
  userAgent: true,
  requestMethod: true,
  requestPath: true,
  requestBody: true,
  requestHeaders: true,
  responseStatus: true,
  errorMessage: true,
  metadata: true,
  attackPattern: true,
  threatScore: true,
});

export type InsertSecurityLog = z.infer<typeof insertSecurityLogSchema>;
export type SecurityLog = typeof securityLogs.$inferSelect;
