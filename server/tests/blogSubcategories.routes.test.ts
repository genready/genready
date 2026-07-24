import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const {
  mockGetBlogSubcategories,
  mockGetBlogSubcategory,
  mockGetBlogSubcategoryBySlug,
  mockCreateBlogSubcategory,
  mockUpdateBlogSubcategory,
  mockDeleteBlogSubcategory,
} = vi.hoisted(() => ({
  mockGetBlogSubcategories: vi.fn(),
  mockGetBlogSubcategory: vi.fn(),
  mockGetBlogSubcategoryBySlug: vi.fn(),
  mockCreateBlogSubcategory: vi.fn(),
  mockUpdateBlogSubcategory: vi.fn(),
  mockDeleteBlogSubcategory: vi.fn(),
}));

vi.mock('../storage', () => ({
  storage: {
    getBlogSubcategories: mockGetBlogSubcategories,
    getBlogSubcategory: mockGetBlogSubcategory,
    getBlogSubcategoryBySlug: mockGetBlogSubcategoryBySlug,
    createBlogSubcategory: mockCreateBlogSubcategory,
    updateBlogSubcategory: mockUpdateBlogSubcategory,
    deleteBlogSubcategory: mockDeleteBlogSubcategory,
  },
}));

vi.mock('../auth', () => ({
  authenticateToken: (_req: any, _res: any, next: any) => next(),
  requireCmsAccess: (_req: any, _res: any, next: any) => next(),
}));

import blogSubcategoriesRouter from '../routes/blogSubcategories';

const VALID_ID = '11111111-1111-4111-8111-111111111111';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(blogSubcategoriesRouter);
  return app;
}

describe('blog subcategory routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('GET /api/blog-subcategories', () => {
    it('returns the list', async () => {
      mockGetBlogSubcategories.mockResolvedValue([
        { id: VALID_ID, name: 'AI Readiness', slug: 'ai-readiness', color: 'violet', sortOrder: 1 },
      ]);
      const res = await request(makeApp()).get('/api/blog-subcategories');
      expect(res.status).toBe(200);
      expect(res.body.subcategories).toHaveLength(1);
      expect(res.body.subcategories[0].slug).toBe('ai-readiness');
    });
  });

  describe('POST /api/cms/blog-subcategories', () => {
    it('creates a valid subcategory', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue(undefined);
      mockCreateBlogSubcategory.mockResolvedValue({
        id: VALID_ID,
        name: 'GEO',
        slug: 'geo',
        color: 'cyan',
        sortOrder: 0,
      });
      const res = await request(makeApp())
        .post('/api/cms/blog-subcategories')
        .send({ name: 'GEO', slug: 'geo', color: 'cyan' });
      expect(res.status).toBe(201);
      expect(res.body.subcategory.slug).toBe('geo');
      expect(mockCreateBlogSubcategory).toHaveBeenCalledOnce();
    });

    it('rejects an invalid slug with 400', async () => {
      const res = await request(makeApp())
        .post('/api/cms/blog-subcategories')
        .send({ name: 'Bad', slug: 'Not A Slug' });
      expect(res.status).toBe(400);
      expect(mockCreateBlogSubcategory).not.toHaveBeenCalled();
    });

    it('rejects a duplicate slug with 409', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue({ id: 'other', slug: 'geo' });
      const res = await request(makeApp())
        .post('/api/cms/blog-subcategories')
        .send({ name: 'GEO', slug: 'geo' });
      expect(res.status).toBe(409);
      expect(mockCreateBlogSubcategory).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /api/cms/blog-subcategories/:id', () => {
    it('rejects a malformed id with 400', async () => {
      const res = await request(makeApp())
        .patch('/api/cms/blog-subcategories/not-a-uuid')
        .send({ name: 'X' });
      expect(res.status).toBe(400);
    });

    it('returns 404 when the row does not exist', async () => {
      mockUpdateBlogSubcategory.mockResolvedValue(undefined);
      const res = await request(makeApp())
        .patch(`/api/cms/blog-subcategories/${VALID_ID}`)
        .send({ name: 'Renamed' });
      expect(res.status).toBe(404);
    });

    it('blocks a slug collision with a different row (409)', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue({ id: 'someone-else', slug: 'geo' });
      const res = await request(makeApp())
        .patch(`/api/cms/blog-subcategories/${VALID_ID}`)
        .send({ slug: 'geo' });
      expect(res.status).toBe(409);
      expect(mockUpdateBlogSubcategory).not.toHaveBeenCalled();
    });

    it('updates on success', async () => {
      mockGetBlogSubcategoryBySlug.mockResolvedValue(undefined);
      mockUpdateBlogSubcategory.mockResolvedValue({
        id: VALID_ID,
        name: 'Renamed',
        slug: 'renamed',
        color: 'slate',
        sortOrder: 0,
      });
      const res = await request(makeApp())
        .patch(`/api/cms/blog-subcategories/${VALID_ID}`)
        .send({ name: 'Renamed', slug: 'renamed' });
      expect(res.status).toBe(200);
      expect(res.body.subcategory.name).toBe('Renamed');
    });
  });

  describe('DELETE /api/cms/blog-subcategories/:id', () => {
    it('returns 404 when the row does not exist', async () => {
      mockGetBlogSubcategory.mockResolvedValue(undefined);
      const res = await request(makeApp()).delete(`/api/cms/blog-subcategories/${VALID_ID}`);
      expect(res.status).toBe(404);
      expect(mockDeleteBlogSubcategory).not.toHaveBeenCalled();
    });

    it('deletes an existing row', async () => {
      mockGetBlogSubcategory.mockResolvedValue({ id: VALID_ID, slug: 'geo' });
      mockDeleteBlogSubcategory.mockResolvedValue(undefined);
      const res = await request(makeApp()).delete(`/api/cms/blog-subcategories/${VALID_ID}`);
      expect(res.status).toBe(200);
      expect(mockDeleteBlogSubcategory).toHaveBeenCalledWith(VALID_ID);
    });
  });
});
