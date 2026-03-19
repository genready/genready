import { sql } from "drizzle-orm";
import { pgTable, text, varchar, jsonb, timestamp, uuid, index, boolean, integer, bigserial, smallint } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { apiKeys } from "./api";
import { analysisReports } from "./reports";

// Webhook configuration table — one webhook per API key
export const apiWebhooks = pgTable("api_webhooks", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  apiKeyId: uuid("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  url: varchar("url", { length: 2048 }).notNull(),
  secret: varchar("secret", { length: 256 }).notNull(),
  events: text("events").array().notNull().default(sql`'{report.completed}'`),
  active: boolean("active").notNull().default(true),
  lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
  lastDeliveryStatus: smallint("last_delivery_status"),
  failCount: integer("fail_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`NOW()`),
}, (table) => [
  index("idx_api_webhooks_api_key_id").on(table.apiKeyId),
  index("idx_api_webhooks_user_id").on(table.userId),
]);

export type ApiWebhook = typeof apiWebhooks.$inferSelect;

// Webhook delivery log
export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  webhookId: uuid("webhook_id").notNull().references(() => apiWebhooks.id, { onDelete: "cascade" }),
  event: varchar("event", { length: 50 }).notNull(),
  reportId: uuid("report_id").references(() => analysisReports.id, { onDelete: "set null" }),
  payload: jsonb("payload").notNull(),
  statusCode: smallint("status_code"),
  responseBody: varchar("response_body", { length: 1000 }),
  attempt: smallint("attempt").notNull().default(1),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull().default(sql`NOW()`),
  durationMs: integer("duration_ms"),
  // DB-backed retry queue fields
  nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
  retryCount: integer("retry_count").notNull().default(0),
  deliveryStatus: varchar("delivery_status", { length: 20 }).notNull().default("delivered"),
}, (table) => [
  index("idx_webhook_deliveries_webhook_delivered").on(table.webhookId, table.deliveredAt),
  index("idx_webhook_deliveries_pending_retry").on(table.deliveryStatus, table.nextRetryAt),
]);

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
