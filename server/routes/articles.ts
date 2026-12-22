import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { storage } from '../storage';
import { insertArticleSchema, updateArticleSchema } from '@shared/schemas/articles';
import { parseArticleListLimit } from '@shared/articleList';
import { isHelpCategoryId } from '@shared/helpCategories';
import { marked } from 'marked';
import { authenticateToken, requireCmsAccess, type AuthenticatedRequest } from '../auth';
import { z } from 'zod';
import { prerenderArticle } from '../utils/prerender';
import { cachePurge, MD_KEY_PREFIX } from '../ssr/htmlCache';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUUID(value: string): boolean {
  return UUID_REGEX.test(value);
}

/**
 * Drop the SSR HTML cache entries an article write invalidates: the article's
 * own page and the category listing it appears on. Keys are the canonical
 * paths server/ssr/routes.ts caches under (see matchRoute's canonicalPath).
 *
 * Without this, content routes keep serving a stale render for up to their
 * 15 minute TTL with `stale-while-revalidate=86400` on top: an unpublished
 * article stays readable, and a newly published one is missing from `/blog`
 * while `GET /api/articles` already reports it live - which is this repo's
 * documented publication check.
 *
 * Synchronous, in-process, and deliberately not a general invalidation
 * framework: the cache is a module-level Map in a single PM2 fork instance,
 * so a direct delete is the whole mechanism.
 */
function purgeArticleHtml(category: string | null | undefined, slug: string | null | undefined) {
  if (!slug) return;
  const resolved = category === 'help' ? 'help' : 'blog';
  // Each page is cached twice: the HTML, and the markdown version agents get.
  for (const path of [`/${resolved}/${slug}`, `/${resolved}`]) {
    cachePurge(path);
    cachePurge(`${MD_KEY_PREFIX}${path}`);
  }
}

const router = Router();

// Internal key middleware for Den → GenReady pipeline
const requireInternalKey = (req: any, res: any, next: any) => {
  const key = req.headers.authorization?.replace('Bearer ', '');
  const expected = process.env.INTERNAL_API_KEY;
  if (!key || !expected || key.length !== expected.length) {
    return res.status(401).json({ message: 'Unauthorized' });
  }
  const keyBuf = Buffer.from(key);
  const expectedBuf = Buffer.from(expected);
  if (!timingSafeEqual(keyBuf, expectedBuf)) {
    return res.status(401).json({ message: 'Unauthorized' });
  }
  next();
};

// Publish article from Den (internal endpoint)
router.post('/api/cms/articles/publish-from-den', requireInternalKey, async (req, res) => {
  try {
    const {
      denId,
      title,
      content,
      excerpt,
      tags,
      coverImage,
      subcategory,
      genreadyId,
      category,
      slug: providedSlug,
      metricKey,
      helpCategory,
    } = req.body;

    if (!title || !content) {
      return res.status(400).json({ message: 'title and content are required' });
    }

    if (category !== undefined && category !== 'blog' && category !== 'help') {
      return res.status(400).json({ message: "category must be 'blog' or 'help'" });
    }

    // Optional: which /help section the article belongs in. Omitted leaves an
    // existing article's section alone; a new one lands in "More articles".
    if (helpCategory !== undefined && helpCategory !== null && !isHelpCategoryId(helpCategory)) {
      return res.status(400).json({ message: 'helpCategory is not a known help category' });
    }

    // Sync article images from Den to GenReady uploads
    try {
      const fs = await import('fs');
      const path = await import('path');
      const denUploads = '/home/petko/den/public/uploads/articles';
      const genreadyUploads = path.join(process.cwd(), 'uploads', 'articles');
      fs.mkdirSync(genreadyUploads, { recursive: true });
      const imgRefs = content.match(/\/uploads\/articles\/[^\s"')]+/g) || [];
      for (const ref of imgRefs) {
        const filename = path.basename(ref.split('?')[0]); // strip query params
        const src = path.join(denUploads, filename);
        const dest = path.join(genreadyUploads, filename);
        if (fs.existsSync(src)) {
          // Always sync — overwrite if Den version is newer
          const srcStat = fs.statSync(src);
          const destExists = fs.existsSync(dest);
          if (!destExists || srcStat.mtimeMs > fs.statSync(dest).mtimeMs) {
            fs.copyFileSync(src, dest);
          }
        }
      }
    } catch (syncErr) {
      console.warn('Image sync from Den failed (non-fatal):', syncErr);
    }

    const htmlContent = await marked(content);

    const resolvedCategory: 'blog' | 'help' = category === 'help' ? 'help' : 'blog';

    const baseSlug = (providedSlug || title)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
    const slug = await storage.generateUniqueSlug(baseSlug);

    // The Den sends the blog topic as a slug ('geo', 'how-to'). Production stores
    // it as articles.subcategory_id, a FK into blog_subcategories - which is what
    // the blog list and the admin form read. Resolving it here is what stops a
    // Den publish from landing uncategorized and needing a manual admin fix.
    // An unknown slug clears the topic rather than failing the publish.
    const subcategoryProvided = typeof subcategory === 'string' && subcategory.length > 0;
    const subcategoryId = subcategoryProvided
      ? ((await storage.getBlogSubcategoryBySlug(subcategory))?.id ?? null)
      : null;

    const articlePayload = {
      title,
      slug,
      content: htmlContent,
      excerpt: excerpt || '',
      category: resolvedCategory,
      subcategoryId,
      status: 'published' as const,
      featuredImage: coverImage || null,
      metaTitle: title,
      metaDescription: JSON.stringify({ subcategory: subcategory || '', tags: tags || [], denId }),
      publishedAt: new Date(),
      authorId: null,
      ...(metricKey !== undefined ? { metricKey } : {}),
      ...(helpCategory !== undefined ? { helpCategory } : {}),
    };

    let article;
    let oldSlug: string | null = null;
    if (genreadyId) {
      // The Den's stored genreadyId can go stale - an article recreated on this
      // side keeps its denId but gets a fresh uuid. Falling back to the denId
      // lookup re-links the pair instead of 404ing (or, worse, publishing a
      // duplicate). The response returns the real id so the Den can heal itself.
      const existing =
        (await storage.getArticle(genreadyId)) ??
        (denId ? await storage.getArticleByDenId(String(denId)) : undefined);
      if (!existing) {
        return res.status(404).json({ message: 'Article not found' });
      }

      const updatePayload: any = {
        title,
        content: htmlContent,
        excerpt: excerpt || '',
        featuredImage: coverImage || null,
        metaTitle: title,
        metaDescription: JSON.stringify({
          subcategory: subcategory || '',
          tags: tags || [],
          denId,
        }),
        status: 'published',
        publishedAt: new Date(),
        ...(category !== undefined ? { category: resolvedCategory } : {}),
        ...(subcategoryProvided ? { subcategoryId } : {}),
        ...(metricKey !== undefined ? { metricKey } : {}),
        ...(helpCategory !== undefined ? { helpCategory } : {}),
      };

      const normalizedProvidedSlug = providedSlug
        ? providedSlug
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-+|-+$/g, '')
        : null;

      if (normalizedProvidedSlug && normalizedProvidedSlug !== existing.slug) {
        oldSlug = existing.slug;
        updatePayload.slug = await storage.generateUniqueSlug(normalizedProvidedSlug);
      } else if (!normalizedProvidedSlug && existing.title !== title) {
        oldSlug = existing.slug;
        const newBaseSlug = title
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, '')
          .replace(/\s+/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-+|-+$/g, '');
        updatePayload.slug = await storage.generateUniqueSlug(newBaseSlug);
      }

      article = await storage.updateArticle(existing.id, updatePayload);
    } else {
      article = await storage.createArticle(articlePayload);
    }

    if (article) {
      prerenderArticle(article.category || 'blog', article.slug);
      purgeArticleHtml(article.category, article.slug);
      if (oldSlug && oldSlug !== article.slug) {
        prerenderArticle(article.category || 'blog', oldSlug);
        purgeArticleHtml(article.category, oldSlug);
      }
    }

    return res.json({
      success: true,
      article: {
        id: article.id,
        slug: article.slug,
        url: '/' + (article.category === 'help' ? 'help' : 'blog') + '/' + article.slug,
      },
    });
  } catch (error) {
    console.error('Error in publish-from-den:', error);
    return res.status(500).json({ message: 'Failed to publish article' });
  }
});

// Get all articles (admin/editor - includes drafts)
router.get(
  '/api/cms/articles',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { category, status, limit, offset } = req.query;

      const result = await storage.getArticles({
        category: typeof category === 'string' ? category : undefined,
        status: typeof status === 'string' ? status : undefined,
        limit: parseArticleListLimit(limit),
        offset: offset ? parseInt(offset as string) : 0,
      });

      res.json(result);
    } catch (error) {
      console.error('Error fetching articles:', error);
      res.status(500).json({ message: 'Failed to fetch articles' });
    }
  },
);

// Get a single article by ID (admin/editor)
router.get(
  '/api/cms/articles/:id',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid article ID format' });
      }
      const article = await storage.getArticle(id);

      if (!article) {
        return res.status(404).json({ message: 'Article not found' });
      }

      res.json(article);
    } catch (error) {
      console.error('Error fetching article:', error);
      res.status(500).json({ message: 'Failed to fetch article' });
    }
  },
);

// Generate a unique slug from title
router.post(
  '/api/cms/articles/generate-slug',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { title } = req.body;

      if (!title || typeof title !== 'string') {
        return res.status(400).json({ message: 'Title is required' });
      }

      const slug = await storage.generateUniqueSlug(title);
      res.json({ slug });
    } catch (error) {
      console.error('Error generating slug:', error);
      res.status(500).json({ message: 'Failed to generate slug' });
    }
  },
);

// Create a new article (admin/editor)
router.post(
  '/api/cms/articles',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const articleData = insertArticleSchema.parse(req.body);

      const article = await storage.createArticle({
        ...articleData,
        authorId: authReq.account!.actorId,
        publishedAt: articleData.status === 'published' ? new Date() : null,
      });

      if (article.status === 'published') {
        prerenderArticle(article.category, article.slug);
      }
      // Purge regardless of status: a draft still changes what `/blog` should
      // render if the slug was previously live, and purging a key that isn't
      // cached is a no-op.
      purgeArticleHtml(article.category, article.slug);

      res.json({
        message: 'Article created successfully',
        article,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: 'Invalid article data',
          errors: error.errors,
        });
      }

      console.error('Error creating article:', error);
      res.status(500).json({ message: 'Failed to create article' });
    }
  },
);

// Update an article (admin/editor)
router.patch(
  '/api/cms/articles/:id',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid article ID format' });
      }
      const updates = updateArticleSchema.parse(req.body);

      const existingArticle = await storage.getArticle(id);
      if (!existingArticle) {
        return res.status(404).json({ message: 'Article not found' });
      }

      const isNewlyPublished =
        updates.status === 'published' && existingArticle.status !== 'published';
      if (isNewlyPublished) {
        updates.publishedAt = new Date();
      }

      const article = await storage.updateArticle(id, updates);

      if (isNewlyPublished && article) {
        prerenderArticle(article.category, article.slug);
      }

      // Every update invalidates the cached HTML, not just a publish: an
      // unpublish, a retitle, or a body edit all change what is served. Purge
      // both spellings so a slug or category change clears the old page too.
      purgeArticleHtml(existingArticle.category, existingArticle.slug);
      if (article) {
        purgeArticleHtml(article.category, article.slug);
      }

      res.json({
        message: 'Article updated successfully',
        article,
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          message: 'Invalid article data',
          errors: error.errors,
        });
      }

      console.error('Error updating article:', error);
      res.status(500).json({ message: 'Failed to update article' });
    }
  },
);

// Delete an article (admin/editor)
router.delete(
  '/api/cms/articles/:id',
  authenticateToken as any,
  requireCmsAccess as any,
  async (req, res) => {
    try {
      const { id } = req.params;
      if (!isValidUUID(id)) {
        return res.status(400).json({ message: 'Invalid article ID format' });
      }

      const article = await storage.getArticle(id);
      if (!article) {
        return res.status(404).json({ message: 'Article not found' });
      }

      await storage.deleteArticle(id);
      purgeArticleHtml(article.category, article.slug);

      res.json({ message: 'Article deleted successfully' });
    } catch (error) {
      console.error('Error deleting article:', error);
      res.status(500).json({ message: 'Failed to delete article' });
    }
  },
);

// Public article routes (no auth required)

// Get published articles for public display
router.get('/api/articles', async (req, res) => {
  try {
    const { category, limit, offset } = req.query;

    const result = await storage.getArticles({
      category: typeof category === 'string' ? category : undefined,
      status: 'published',
      limit: parseArticleListLimit(limit),
      offset: offset ? parseInt(offset as string) : 0,
    });

    res.json(result);
  } catch (error) {
    console.error('Error fetching public articles:', error);
    res.status(500).json({ message: 'Failed to fetch articles' });
  }
});

// Get popular articles by view count
router.get('/api/articles/popular', async (req, res) => {
  try {
    const { category, limit } = req.query;
    const cat = typeof category === 'string' ? category : 'help';
    const lim = limit ? parseInt(limit as string) : 6;
    const popularArticles = await storage.getPopularArticles(cat, lim);
    res.json({ articles: popularArticles });
  } catch (error) {
    console.error('Error fetching popular articles:', error);
    res.status(500).json({ message: 'Failed to fetch popular articles' });
  }
});

// Get a published article by category and slug
router.get('/api/articles/:category/:slug', async (req, res) => {
  try {
    const { category, slug } = req.params;

    if (!['blog', 'help'].includes(category)) {
      return res.status(400).json({ message: 'Invalid category' });
    }

    const article = await storage.getArticleBySlug(category, slug);

    if (!article) {
      return res.status(404).json({ message: 'Article not found' });
    }

    if (article.status !== 'published') {
      return res.status(404).json({ message: 'Article not found' });
    }

    res.json(article);
  } catch (error) {
    console.error('Error fetching article by slug:', error);
    res.status(500).json({ message: 'Failed to fetch article' });
  }
});

// Increment article view count
router.post('/api/articles/:category/:slug/view', async (req, res) => {
  try {
    const { category, slug } = req.params;
    if (!['blog', 'help'].includes(category)) {
      return res.status(400).json({ message: 'Invalid category' });
    }
    await storage.incrementArticleViewCount(category, slug);
    res.json({ success: true });
  } catch (error) {
    console.error('Error incrementing article view:', error);
    res.status(500).json({ message: 'Failed to track view' });
  }
});

// Every metric key with a published help article.
//
// MUST stay above /api/help/:metricKey. Express matches routes in
// registration order, so if the param route is registered first it captures
// 'keys' as a metricKey and this handler is unreachable.
router.get('/api/help/keys', async (_req, res) => {
  try {
    const keys = await storage.listHelpMetricKeys();
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.json({ keys });
  } catch (error) {
    console.error('Error listing help metric keys:', error);
    res.status(500).json({ message: 'Failed to list help metric keys' });
  }
});

// Get a published help article by its metric key
router.get('/api/help/:metricKey', async (req, res) => {
  try {
    const { metricKey } = req.params;
    const article = await storage.getArticleByMetricKey(metricKey);

    if (!article) {
      return res.status(404).json({ message: 'Help article not found' });
    }

    res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.json({
      title: article.title,
      slug: article.slug,
      content: article.content,
      excerpt: article.excerpt,
    });
  } catch (error) {
    console.error('Error fetching help by metric key:', error);
    res.status(500).json({ message: 'Failed to fetch help article' });
  }
});

export default router;
