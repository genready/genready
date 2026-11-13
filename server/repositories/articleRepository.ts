import {
  articles,
  type Article,
  type InsertArticle,
  type UpdateArticle,
} from '@shared/schemas/articles';
import { db } from '../db';
import { eq, sql, desc, and } from 'drizzle-orm';
import { withSanitizedContent } from '../utils/articleHtml';

export class ArticleRepository {
  async getArticles(params?: {
    category?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ articles: Article[]; total: number }> {
    const { category, status, limit = 20, offset = 0 } = params || {};

    // Build where conditions
    const conditions = [];
    if (category) {
      conditions.push(eq(articles.category, category));
    }
    if (status) {
      conditions.push(eq(articles.status, status));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    // Get total count
    const countResult = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(articles)
      .where(whereClause);
    const total = countResult[0]?.count || 0;

    // Get paginated articles
    const articleList = await db
      .select()
      .from(articles)
      .where(whereClause)
      .orderBy(desc(articles.createdAt))
      .limit(limit)
      .offset(offset);

    return { articles: articleList, total };
  }

  async getArticle(id: string): Promise<Article | undefined> {
    const [article] = await db.select().from(articles).where(eq(articles.id, id));
    return article || undefined;
  }

  async getArticleBySlug(category: string, slug: string): Promise<Article | undefined> {
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.category, category), eq(articles.slug, slug)));
    return article || undefined;
  }

  async getArticleByMetricKey(metricKey: string): Promise<Article | undefined> {
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.metricKey, metricKey), eq(articles.status, 'published')));
    return article || undefined;
  }

  async createArticle(article: InsertArticle): Promise<Article> {
    const [created] = await db.insert(articles).values(withSanitizedContent(article)).returning();
    return created;
  }

  async updateArticle(id: string, updates: UpdateArticle): Promise<Article> {
    const [updated] = await db
      .update(articles)
      .set({ ...withSanitizedContent(updates), updatedAt: new Date() })
      .where(eq(articles.id, id))
      .returning();
    return updated;
  }

  async deleteArticle(id: string): Promise<void> {
    await db.delete(articles).where(eq(articles.id, id));
  }

  async incrementArticleViewCount(category: string, slug: string): Promise<void> {
    await db
      .update(articles)
      .set({ viewCount: sql`${articles.viewCount} + 1` })
      .where(
        and(
          eq(articles.category, category),
          eq(articles.slug, slug),
          eq(articles.status, 'published'),
        ),
      );
  }

  async getPopularArticles(category: string, limit: number = 6): Promise<Article[]> {
    return await db
      .select()
      .from(articles)
      .where(
        and(
          eq(articles.category, category),
          eq(articles.status, 'published'),
          sql`${articles.viewCount} > 0`,
        ),
      )
      .orderBy(desc(articles.viewCount))
      .limit(limit);
  }

  async generateUniqueSlug(baseSlug: string): Promise<string> {
    // Normalize the slug
    const slug = baseSlug
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    // Check if slug exists
    const existing = await db
      .select({ slug: articles.slug })
      .from(articles)
      .where(sql`${articles.slug} LIKE ${slug + '%'}`);

    if (existing.length === 0) {
      return slug;
    }

    // Find a unique suffix
    const existingSlugs = new Set(existing.map((a) => a.slug));
    let counter = 1;
    let uniqueSlug = slug;
    while (existingSlugs.has(uniqueSlug)) {
      uniqueSlug = `${slug}-${counter}`;
      counter++;
    }

    return uniqueSlug;
  }
}

export const articleRepository = new ArticleRepository();
