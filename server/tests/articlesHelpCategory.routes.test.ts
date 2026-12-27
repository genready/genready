import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { ARTICLE_LIST_LIMIT } from '@shared/articleList';

// Help center categories are stored on the article (articles.help_category),
// and list pages must receive the whole category. Both regressions this
// covers were silent: an unknown category would file an article nowhere, and
// the API's default page of 20 hid every older help article from /help.

const { mockGetArticle, mockCreateArticle, mockUpdateArticle, mockGetArticles } = vi.hoisted(
  () => ({
    mockGetArticle: vi.fn(),
    mockCreateArticle: vi.fn(),
    mockUpdateArticle: vi.fn(),
    mockGetArticles: vi.fn(),
  }),
);

vi.mock('../db', () => ({ db: {}, pool: {} }));

vi.mock('../storage', () => ({
  storage: {
    getArticle: mockGetArticle,
    createArticle: mockCreateArticle,
    updateArticle: mockUpdateArticle,
    getArticles: mockGetArticles,
    generateUniqueSlug: vi.fn(async (s: string) => s),
    getArticleBySlug: vi.fn(),
    getArticleByDenId: vi.fn(),
    getBlogSubcategoryBySlug: vi.fn(),
  },
}));

vi.mock('../auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    withOwnerAccount(req, { id: 'user-1' });
    next();
  },
  requireCmsAccess: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../utils/prerender', () => ({ prerenderPage: vi.fn(), dropPrerenderedPage: vi.fn() }));

import articlesRouter from '../routes/articles';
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

const helpArticle = {
  title: 'llms.txt',
  slug: 'llms-txt-file',
  content: '<p>Body</p>',
  category: 'help',
  status: 'published',
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetArticles.mockResolvedValue({ articles: [], total: 0 });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/articles limit', () => {
  it('keeps the default page of 20 when no limit is given', async () => {
    await request(makeApp()).get('/api/articles?category=help');
    expect(mockGetArticles).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }));
  });

  it('honours a limit up to the ceiling', async () => {
    await request(makeApp()).get(`/api/articles?category=help&limit=${ARTICLE_LIST_LIMIT}`);
    expect(mockGetArticles).toHaveBeenCalledWith(
      expect.objectContaining({ limit: ARTICLE_LIST_LIMIT }),
    );
  });

  it('clamps an oversized limit instead of running an unbounded query', async () => {
    await request(makeApp()).get('/api/articles?category=help&limit=999999');
    expect(mockGetArticles).toHaveBeenCalledWith(
      expect.objectContaining({ limit: ARTICLE_LIST_LIMIT }),
    );
  });

  it('applies the same limit rules to the CMS list the admin editor reads', async () => {
    await request(makeApp()).get(`/api/cms/articles?limit=${ARTICLE_LIST_LIMIT}`);
    expect(mockGetArticles).toHaveBeenCalledWith(
      expect.objectContaining({ limit: ARTICLE_LIST_LIMIT }),
    );
  });
});

describe('CMS writes validate helpCategory', () => {
  it('stores a known category on create', async () => {
    mockCreateArticle.mockImplementation(async (a) => ({ id: ID, ...a }));
    const res = await request(makeApp())
      .post('/api/cms/articles')
      .send({ ...helpArticle, helpCategory: 'machine-readable', helpOrder: 10 });

    expect(res.status).toBe(200);
    expect(mockCreateArticle).toHaveBeenCalledWith(
      expect.objectContaining({ helpCategory: 'machine-readable', helpOrder: 10 }),
    );
  });

  it('accepts null, which files the article under "More articles"', async () => {
    mockCreateArticle.mockImplementation(async (a) => ({ id: ID, ...a }));
    const res = await request(makeApp())
      .post('/api/cms/articles')
      .send({ ...helpArticle, helpCategory: null });
    expect(res.status).toBe(200);
  });

  it('rejects an unknown category on create', async () => {
    const res = await request(makeApp())
      .post('/api/cms/articles')
      .send({ ...helpArticle, helpCategory: 'Machine readable' });
    expect(res.status).toBe(400);
    expect(mockCreateArticle).not.toHaveBeenCalled();
  });

  it('rejects an unknown category or a negative order on update', async () => {
    const bad = await request(makeApp())
      .patch(`/api/cms/articles/${ID}`)
      .send({ helpCategory: 'nope' });
    expect(bad.status).toBe(400);

    const negative = await request(makeApp())
      .patch(`/api/cms/articles/${ID}`)
      .send({ helpOrder: -1 });
    expect(negative.status).toBe(400);
    expect(mockUpdateArticle).not.toHaveBeenCalled();
  });
});

describe('publish-from-den helpCategory', () => {
  beforeEach(() => {
    vi.stubEnv('INTERNAL_API_KEY', DEN_KEY);
    mockCreateArticle.mockImplementation(async (a) => ({ id: ID, ...a }));
  });

  const publish = (body: object) =>
    request(makeApp())
      .post('/api/cms/articles/publish-from-den')
      .set('Authorization', `Bearer ${DEN_KEY}`)
      .send({ title: 'llms.txt', content: 'Body', category: 'help', ...body });

  it('passes a known category through', async () => {
    const res = await publish({ helpCategory: 'machine-readable' });
    expect(res.status).toBe(200);
    expect(mockCreateArticle).toHaveBeenCalledWith(
      expect.objectContaining({ helpCategory: 'machine-readable' }),
    );
  });

  it('leaves the category unset when omitted', async () => {
    await publish({});
    expect(mockCreateArticle.mock.calls[0][0]).not.toHaveProperty('helpCategory');
  });

  it('rejects an unknown category', async () => {
    const res = await publish({ helpCategory: 'agents' });
    expect(res.status).toBe(400);
    expect(mockCreateArticle).not.toHaveBeenCalled();
  });
});
