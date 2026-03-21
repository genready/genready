import { sql } from "drizzle-orm";
import { pgTable, text, varchar, uuid, timestamp, index, integer } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { users } from "./auth";

// CMS Articles schema for Help pages and Blog posts
export const articles = pgTable("articles", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  title: varchar("title", { length: 500 }).notNull(),
  slug: varchar("slug", { length: 255 }).notNull().unique(),
  content: text("content").notNull(), // Rich text HTML content
  excerpt: varchar("excerpt", { length: 500 }), // Short description for SEO and previews
  category: varchar("category", { length: 20 }).notNull(), // 'blog' or 'help'
  status: varchar("status", { length: 20 }).notNull().default("draft"), // 'draft' or 'published'
  authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
  featuredImage: text("featured_image"), // URL or path to featured image
  metaTitle: varchar("meta_title", { length: 200 }), // SEO meta title
  metaDescription: varchar("meta_description", { length: 500 }), // SEO meta description
  metricKey: varchar("metric_key", { length: 80 }), // Links a help article to a specific report metric
  viewCount: integer("view_count").notNull().default(0), // Track article views for popular articles
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`NOW()`),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().default(sql`NOW()`)
}, (table) => [
  index("idx_articles_category_status").on(table.category, table.status),
  index("idx_articles_published_at").on(table.publishedAt),
  index("idx_articles_author_id").on(table.authorId),
  index("idx_articles_metric_key").on(table.metricKey),
]);

export const insertArticleSchema = createInsertSchema(articles).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const updateArticleSchema = createInsertSchema(articles).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).partial();

export type InsertArticle = z.infer<typeof insertArticleSchema>;
export type UpdateArticle = z.infer<typeof updateArticleSchema>;
export type Article = typeof articles.$inferSelect;
