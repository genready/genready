import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// I5 regression coverage.
//
// Design section 5 requires an explicit purge of the content pages on article
// publish or update - the 15 minute TTL plus `stale-while-revalidate=86400`
// means an unpublished article stays readable and a newly published one is
// missing from `/blog` long after `GET /api/articles` reports it live, which
// is this repo's documented publication check. A purge existed but
// nothing called it.

const { mockGetArticle, mockCreateArticle, mockUpdateArticle, mockDeleteArticle, mockGetArticles } =
  vi.hoisted(() => ({
    mockGetArticle: vi.fn(),
    mockCreateArticle: vi.fn(),
    mockUpdateArticle: vi.fn(),
    mockDeleteArticle: vi.fn(),
    mockGetArticles: vi.fn(),
  }));

vi.mock('../db', () => ({ db: {}, pool: {} }));

vi.mock('../storage', () => ({
  storage: {
    getArticle: mockGetArticle,
    createArticle: mockCreateArticle,
    updateArticle: mockUpdateArticle,
    deleteArticle: mockDeleteArticle,
    getArticles: mockGetArticles,
    generateUniqueSlug: vi.fn(async (s: string) => s),
    getArticleBySlug: vi.fn(),
    getBlogSubcategories: vi.fn(),
  },
}));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'user-1' });
    next();
  },
  requireCmsAccess: (_req: any, _res: any, next: any) => next(),
}));

// Can start another program in real life. articlePages.test.ts has the tests for it.
vi.mock('../utils/prerender', () => ({ prerenderPage: vi.fn(), dropPrerenderedPage: vi.fn() }));

import articlesRouter from '../routes/articles';
import { cacheSet, cacheGet, cacheClear, cacheSize, TTL } from '../ssr/htmlCache';
import { withOwnerAccount } from './helpers/fakeAccount';

const ID = '11111111-1111-4111-8111-111111111111';
/** Throwaway value for the Den pipeline's internal-key check. Not a secret. */
const DEN_KEY = 'den-pipeline-test-value';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(articlesRouter);
  return app;
}

/** Seed the SSR cache the way a real render would. */
function seed(paths: string[]) {
  for (const p of paths) cacheSet(p, `<html>${p}</html>`, TTL.content);
}

beforeEach(() => {
  vi.clearAllMocks();
  cacheClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('article writes purge the SSR HTML cache', () => {
  it('purges the article page and its listing on update', async () => {
    seed(['/blog/my-post', '/blog', '/help', '/privacy']);
    mockGetArticle.mockResolvedValue({
      id: ID,
      slug: 'my-post',
      category: 'blog',
      status: 'draft',
    });
    mockUpdateArticle.mockResolvedValue({
      id: ID,
      slug: 'my-post',
      category: 'blog',
      status: 'published',
    });

    const res = await request(makeApp())
      .patch(`/api/cms/articles/${ID}`)
      .send({ status: 'published' });

    expect(res.status).toBe(200);
    expect(cacheGet('/blog/my-post')).toBeNull();
    expect(cacheGet('/blog')).toBeNull();
    // Unrelated pages survive: this is a targeted purge, not a cache flush.
    expect(cacheGet('/help')).not.toBeNull();
    expect(cacheGet('/privacy')).not.toBeNull();
  });

  it('also purges the markdown versions of the article and its listing', async () => {
    seed(['md:/blog/my-post', 'md:/blog', 'md:/help']);
    mockGetArticle.mockResolvedValue({
      id: ID,
      slug: 'my-post',
      category: 'blog',
      status: 'published',
    });
    mockUpdateArticle.mockResolvedValue({
      id: ID,
      slug: 'my-post',
      category: 'blog',
      status: 'published',
    });

    const res = await request(makeApp())
      .patch(`/api/cms/articles/${ID}`)
      .send({ title: 'New title' });

    expect(res.status).toBe(200);
    expect(cacheGet('md:/blog/my-post')).toBeNull();
    expect(cacheGet('md:/blog')).toBeNull();
    expect(cacheGet('md:/help')).not.toBeNull();
  });

  it('purges both the old and the new page when the slug changes', async () => {
    seed(['/blog/old-slug', '/blog/new-slug', '/blog']);
    mockGetArticle.mockResolvedValue({
      id: ID,
      slug: 'old-slug',
      category: 'blog',
      status: 'published',
    });
    mockUpdateArticle.mockResolvedValue({
      id: ID,
      slug: 'new-slug',
      category: 'blog',
      status: 'published',
    });

    const res = await request(makeApp())
      .patch(`/api/cms/articles/${ID}`)
      .send({ slug: 'new-slug' });

    expect(res.status).toBe(200);
    expect(cacheGet('/blog/old-slug')).toBeNull();
    expect(cacheGet('/blog/new-slug')).toBeNull();
    expect(cacheSize()).toBe(0);
  });

  it('purges an unpublish, not only a publish', async () => {
    seed(['/help/guide', '/help']);
    mockGetArticle.mockResolvedValue({
      id: ID,
      slug: 'guide',
      category: 'help',
      status: 'published',
    });
    mockUpdateArticle.mockResolvedValue({
      id: ID,
      slug: 'guide',
      category: 'help',
      status: 'draft',
    });

    await request(makeApp()).patch(`/api/cms/articles/${ID}`).send({ status: 'draft' });

    expect(cacheGet('/help/guide')).toBeNull();
    expect(cacheGet('/help')).toBeNull();
  });

  it('purges the listing on create', async () => {
    seed(['/blog']);
    mockCreateArticle.mockResolvedValue({
      id: ID,
      slug: 'fresh',
      category: 'blog',
      status: 'published',
    });

    const res = await request(makeApp()).post('/api/cms/articles').send({
      title: 'Fresh',
      slug: 'fresh',
      content: '<p>hi</p>',
      category: 'blog',
      status: 'published',
    });

    expect(res.status).toBe(200);
    expect(cacheGet('/blog')).toBeNull();
  });

  it('purges on delete', async () => {
    seed(['/blog/doomed', '/blog']);
    mockGetArticle.mockResolvedValue({
      id: ID,
      slug: 'doomed',
      category: 'blog',
      status: 'published',
    });
    mockDeleteArticle.mockResolvedValue(undefined);

    const res = await request(makeApp()).delete(`/api/cms/articles/${ID}`);

    expect(res.status).toBe(200);
    expect(cacheGet('/blog/doomed')).toBeNull();
    expect(cacheGet('/blog')).toBeNull();
  });

  it('purges the old and the new place when a publish from the Den moves an article', async () => {
    seed(['/blog/moved', '/blog', '/help']);
    vi.stubEnv('INTERNAL_API_KEY', DEN_KEY);
    const article = { id: ID, title: 'Moved', slug: 'moved', status: 'published' };
    mockGetArticle.mockResolvedValue({ ...article, category: 'blog' });
    mockUpdateArticle.mockResolvedValue({ ...article, category: 'help' });

    const res = await request(makeApp())
      .post('/api/cms/articles/publish-from-den')
      .set('Authorization', `Bearer ${DEN_KEY}`)
      .send({ title: 'Moved', content: '# hi', genreadyId: ID, category: 'help' });

    expect(res.status).toBe(200);
    expect(cacheSize()).toBe(0);
  });

  it('purges on the Den publish pipeline', async () => {
    seed(['/blog/from-den', '/blog']);
    vi.stubEnv('INTERNAL_API_KEY', DEN_KEY);
    mockCreateArticle.mockResolvedValue({
      id: ID,
      slug: 'from-den',
      category: 'blog',
      status: 'published',
    });

    const res = await request(makeApp())
      .post('/api/cms/articles/publish-from-den')
      .set('Authorization', `Bearer ${DEN_KEY}`)
      .send({ title: 'From Den', content: '# hi', slug: 'from-den' });

    expect(res.status).toBe(200);
    expect(cacheGet('/blog/from-den')).toBeNull();
    expect(cacheGet('/blog')).toBeNull();
  });
});
