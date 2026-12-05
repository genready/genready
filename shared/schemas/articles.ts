import { sql } from 'drizzle-orm';
import { pgTable, text, varchar, uuid, timestamp, index, integer } from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { z } from 'zod';
import { users } from './auth';
import { helpCategoryIdSchema } from '../helpCategories';

// Blog subcategories (topics): an admin-managed taxonomy for organizing blog
// posts, e.g. "AI Readiness", "GEO", "How-to". Distinct from articles.category,
// which is the content TYPE ('blog' | 'help') and drives the URL prefix.
export const blogSubcategories = pgTable(
  'blog_subcategories',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: varchar('name', { length: 60 }).notNull(), // Display label, e.g. "AI Readiness"
    slug: varchar('slug', { length: 80 }).notNull().unique(), // URL/query-safe key, e.g. "ai-readiness"
    color: varchar('color', { length: 40 }).notNull().default('slate'), // Chip color token for the blog list
    description: varchar('description', { length: 200 }), // Optional admin-facing note
    sortOrder: integer('sort_order').notNull().default(0), // Manual ordering in menus/filters
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [index('idx_blog_subcategories_sort').on(table.sortOrder)],
);

// CMS Articles schema for Help pages and Blog posts
export const articles = pgTable(
  'articles',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    title: varchar('title', { length: 500 }).notNull(),
    slug: varchar('slug', { length: 255 }).notNull().unique(),
    content: text('content').notNull(), // Rich text HTML content
    excerpt: varchar('excerpt', { length: 500 }), // Short description for SEO and previews
    category: varchar('category', { length: 20 }).notNull(), // 'blog' or 'help'
    subcategoryId: uuid('subcategory_id').references(() => blogSubcategories.id, {
      onDelete: 'set null',
    }), // Optional blog topic; null = uncategorized
    status: varchar('status', { length: 20 }).notNull().default('draft'), // 'draft' or 'published'
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    featuredImage: text('featured_image'), // URL or path to featured image
    metaTitle: varchar('meta_title', { length: 200 }), // SEO meta title
    metaDescription: varchar('meta_description', { length: 500 }), // SEO meta description
    metricKey: varchar('metric_key', { length: 80 }), // Links a help article to a specific report metric
    helpCategory: varchar('help_category', { length: 40 }), // Help center section (shared/helpCategories.ts); null = "More articles"
    helpOrder: integer('help_order').notNull().default(0), // Position within its help category, ascending
    viewCount: integer('view_count').notNull().default(0), // Track article views for popular articles
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_articles_category_status').on(table.category, table.status),
    index('idx_articles_published_at').on(table.publishedAt),
    index('idx_articles_author_id').on(table.authorId),
    index('idx_articles_metric_key').on(table.metricKey),
    index('idx_articles_subcategory_id').on(table.subcategoryId),
  ],
);

// help_category is free text in the database so a newer deploy's category
// cannot break an older one, but writes are held to the known set.
// A URL/query-safe slug: lowercase letters, numbers, and single hyphens.
// Prerender writes /<category>/<slug>.html, so '../' must never pass (audit run-3).
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MESSAGE = 'Slug must be lowercase alphanumeric with single hyphens';

const articleRefinements = {
  slug: () => z.string().min(1).max(255).regex(SLUG_PATTERN, SLUG_MESSAGE),
  category: () => z.enum(['blog', 'help']),
  // A refinement replaces the column's own optionality, so restate it: both
  // are optional on insert (null category, order defaults to 0).
  helpCategory: () => helpCategoryIdSchema.nullable().optional(),
  helpOrder: () => z.number().int().min(0).max(10_000).optional(),
};

export const insertArticleSchema = createInsertSchema(articles, articleRefinements).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const updateArticleSchema = createInsertSchema(articles, articleRefinements)
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
  })
  .partial();

const subcategorySlug = z.string().min(1).max(80).regex(SLUG_PATTERN, SLUG_MESSAGE);

export const insertBlogSubcategorySchema = createInsertSchema(blogSubcategories, {
  name: (schema) => schema.min(1).max(60),
  slug: () => subcategorySlug,
  color: (schema) => schema.max(40),
  description: (schema) => schema.max(200),
}).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const updateBlogSubcategorySchema = insertBlogSubcategorySchema.partial();

export type InsertArticle = z.infer<typeof insertArticleSchema>;
export type UpdateArticle = z.infer<typeof updateArticleSchema>;
export type Article = typeof articles.$inferSelect;

export type InsertBlogSubcategory = z.infer<typeof insertBlogSubcategorySchema>;
export type UpdateBlogSubcategory = z.infer<typeof updateBlogSubcategorySchema>;
export type BlogSubcategory = typeof blogSubcategories.$inferSelect;
