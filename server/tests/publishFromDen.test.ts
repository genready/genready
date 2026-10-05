import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  mockGetArticle,
  mockGetArticleByDenId,
  mockCreateArticle,
  mockUpdateArticle,
  mockGenerateUniqueSlug,
  mockGetBlogSubcategoryBySlug,
} = vi.hoisted(() => ({
  mockGetArticle: vi.fn(),
  mockGetArticleByDenId: vi.fn(),
  mockCreateArticle: vi.fn(),
  mockUpdateArticle: vi.fn(),
  mockGenerateUniqueSlug: vi.fn(),
  mockGetBlogSubcategoryBySlug: vi.fn(),
}));

vi.mock('../storage', () => ({
  storage: {
    getArticle: mockGetArticle,
    getArticleByDenId: mockGetArticleByDenId,
    createArticle: mockCreateArticle,
    updateArticle: mockUpdateArticle,
    generateUniqueSlug: mockGenerateUniqueSlug,
    getBlogSubcategoryBySlug: mockGetBlogSubcategoryBySlug,
  },
}));

vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  requireCmsAccess: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../utils/prerender', () => ({ prerenderArticle: vi.fn() }));
vi.mock('../ssr/htmlCache', () => ({ cachePurge: vi.fn(), MD_KEY_PREFIX: 'md:' }));

import articlesRouter from '../routes/articles';

const KEY = 'test-internal-key';
const GEO_ID = '22222222-2222-4222-8222-222222222222';
const LIVE_ID = '33333333-3333-4333-8333-333333333333';
const STALE_ID = '44444444-4444-4444-8444-444444444444';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(articlesRouter);
  return app;
}

function publish(body: Record<string, unknown>) {
  return request(makeApp())
    .post('/api/cms/articles/publish-from-den')
    .set('Authorization', `Bearer ${KEY}`)
    .send(body);
}

const BASE = {
  denId: '1772524800000',
  title: 'How AI Search Engines Work',
  content: 'Body copy.',
  excerpt: 'Short.',
  tags: ['geo'],
};

describe('POST /api/cms/articles/publish-from-den', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INTERNAL_API_KEY = KEY;
    mockGenerateUniqueSlug.mockImplementation(async (s: string) => s);
    mockCreateArticle.mockImplementation(async (a: any) => ({ ...a, id: LIVE_ID }));
    mockUpdateArticle.mockImplementation(async (id: string, u: any) => ({
      ...u,
      id,
      slug: u.slug || 'existing-slug',
      category: u.category || 'blog',
    }));
    mockGetBlogSubcategoryBySlug.mockResolvedValue(undefined);
    mockGetArticleByDenId.mockResolvedValue(undefined);
  });

  describe('subcategory (blog topic)', () => {
    it('resolves the Den subcategory slug to subcategoryId when creating', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue({ id: GEO_ID, slug: 'geo' });

      const res = await publish({ ...BASE, subcategory: 'geo' });

      expect(res.status).toBe(200);
      expect(mockGetBlogSubcategoryBySlug).toHaveBeenCalledWith('geo');
      expect(mockCreateArticle).toHaveBeenCalledWith(
        expect.objectContaining({ subcategoryId: GEO_ID }),
      );
    });

    it('resolves the Den subcategory slug to subcategoryId when updating', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue({ id: GEO_ID, slug: 'geo' });
      mockGetArticle.mockResolvedValue({ id: LIVE_ID, slug: 'existing-slug', title: BASE.title });

      const res = await publish({ ...BASE, subcategory: 'geo', genreadyId: LIVE_ID });

      expect(res.status).toBe(200);
      expect(mockUpdateArticle).toHaveBeenCalledWith(
        LIVE_ID,
        expect.objectContaining({ subcategoryId: GEO_ID }),
      );
    });

    it('leaves subcategoryId null when the slug matches no topic', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue(undefined);

      const res = await publish({ ...BASE, subcategory: 'not-a-real-topic' });

      expect(res.status).toBe(200);
      expect(mockCreateArticle).toHaveBeenCalledWith(
        expect.objectContaining({ subcategoryId: null }),
      );
    });

    it('does not overwrite an existing topic when the Den sends no subcategory', async () => {
      mockGetArticle.mockResolvedValue({ id: LIVE_ID, slug: 'existing-slug', title: BASE.title });

      const res = await publish({ ...BASE, genreadyId: LIVE_ID });

      expect(res.status).toBe(200);
      expect(mockUpdateArticle.mock.calls[0][1]).not.toHaveProperty('subcategoryId');
    });
  });

  describe('stale genreadyId recovery', () => {
    it('updates the article matching denId when genreadyId no longer exists', async () => {
      mockGetArticle.mockResolvedValue(undefined);
      mockGetArticleByDenId.mockResolvedValue({
        id: LIVE_ID,
        slug: 'existing-slug',
        title: BASE.title,
      });

      const res = await publish({ ...BASE, genreadyId: STALE_ID });

      expect(res.status).toBe(200);
      expect(mockGetArticleByDenId).toHaveBeenCalledWith(BASE.denId);
      expect(mockUpdateArticle).toHaveBeenCalledWith(LIVE_ID, expect.anything());
      expect(mockCreateArticle).not.toHaveBeenCalled();
      expect(res.body.article.id).toBe(LIVE_ID);
    });

    it('still 404s when neither genreadyId nor denId matches an article', async () => {
      mockGetArticle.mockResolvedValue(undefined);
      mockGetArticleByDenId.mockResolvedValue(undefined);

      const res = await publish({ ...BASE, genreadyId: STALE_ID });

      expect(res.status).toBe(404);
      expect(mockCreateArticle).not.toHaveBeenCalled();
    });
  });
});
