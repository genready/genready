import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useState, useMemo, useEffect } from 'react';
import { Calendar, BookOpen, Clock, ChevronRight, ArrowRight } from 'lucide-react';
import { setPageSEO } from '@/lib/seo';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';

interface Article {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  status: 'draft' | 'published';
  featuredImage: string | null;
  publishedAt: string | null;
  createdAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function readTime(content: string): number {
  const words = content
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1).length;
  return Math.max(1, Math.ceil(words / 200));
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

// Derive a display category from article title/excerpt for client-side filtering
function deriveCategory(a: Article): string {
  const text = `${a.title} ${a.excerpt ?? ''}`.toLowerCase();
  if (/^how to /i.test(a.title)) return 'How to';
  if (/crawl|crawler|bot|spider|gptbot|claudebot|perplexity/i.test(text)) return 'AI Crawlers';
  if (/javascript|js|render|ssr|spa|react|vue|angular|next\.?js/i.test(text)) return 'Technical';
  if (/content|word.?count|quote|statistic|extract/i.test(text)) return 'Content Strategy';
  if (/author|trust|e-e-a-t|authority|fresh|recen/i.test(text)) return 'Authority';
  if (/seo|search|rank|index/i.test(text)) return 'SEO';
  return 'Insights';
}

const CATEGORY_COLORS: Record<string, string> = {
  'How to': 'bg-cyan-100 text-cyan-700',
  'AI Crawlers': 'bg-blue-100 text-blue-700',
  Technical: 'bg-violet-100 text-violet-700',
  'Content Strategy': 'bg-amber-100 text-amber-700',
  Authority: 'bg-emerald-100 text-emerald-700',
  SEO: 'bg-pink-100 text-pink-700',
  Insights: 'bg-slate-100 text-slate-600',
};

// ── Sub-components ────────────────────────────────────────────────────────────

function ReadTimeBadge({ minutes }: { minutes: number }) {
  return (
    <span className="flex items-center gap-1 text-slate-600 text-xs">
      <Clock className="w-3 h-3" />
      {minutes} min read
    </span>
  );
}

function CategoryBadge({ category }: { category: string }) {
  return (
    <span
      className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full ${CATEGORY_COLORS[category] ?? CATEGORY_COLORS['Insights']}`}
    >
      {category}
    </span>
  );
}

// Full-width hero for the featured/latest post
function HeroCard({ article }: { article: Article }) {
  const mins = readTime(article.content);
  const category = deriveCategory(article);
  const date = formatDate(article.publishedAt || article.createdAt);

  return (
    <Link href={`/blog/${article.slug}`}>
      <div className="group cursor-pointer bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm hover:shadow-lg transition-all">
        {article.featuredImage ? (
          <div className="relative aspect-[21/9] overflow-hidden bg-slate-100">
            <img
              src={article.featuredImage}
              alt={article.title}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 sm:p-8 text-white">
              <div className="flex items-center gap-3 mb-3">
                <CategoryBadge category={category} />
                <span className="text-white/85 text-xs">{date}</span>
                <ReadTimeBadge minutes={mins} />
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold leading-snug mb-2 group-hover:underline decoration-1">
                {article.title}
              </h2>
              {article.excerpt && (
                <p className="text-white/90 text-sm line-clamp-2 max-w-2xl">{article.excerpt}</p>
              )}
              <div className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-white">
                Read article{' '}
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </div>
            </div>
          </div>
        ) : (
          /* No featured image - text-only hero */
          <div className="bg-gradient-to-br from-slate-800 to-slate-900 p-8 sm:p-12 text-white">
            <div className="flex items-center gap-3 mb-4">
              <CategoryBadge category={category} />
              <span className="text-white/85 text-xs">{date}</span>
              <ReadTimeBadge minutes={mins} />
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold leading-snug mb-3 group-hover:underline decoration-1">
              {article.title}
            </h2>
            {article.excerpt && (
              <p className="text-white/90 text-base line-clamp-3 max-w-2xl mb-5">
                {article.excerpt}
              </p>
            )}
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-white">
              Read article{' '}
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </div>
          </div>
        )}
      </div>
    </Link>
  );
}

// Grid card for non-hero posts
function BlogCard({ article }: { article: Article }) {
  const mins = readTime(article.content);
  const category = deriveCategory(article);
  const date = formatDate(article.publishedAt || article.createdAt);

  return (
    <Link href={`/blog/${article.slug}`}>
      <div className="group cursor-pointer bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm hover:shadow-md hover:border-slate-300 transition-all h-full flex flex-col">
        {article.featuredImage && (
          <div className="aspect-video overflow-hidden bg-slate-100 flex-shrink-0">
            <img
              src={article.featuredImage}
              alt={article.title}
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
          </div>
        )}
        <div className="p-5 flex flex-col flex-1">
          <div className="flex items-center gap-2 mb-3">
            <CategoryBadge category={category} />
          </div>
          <h3 className="font-bold text-slate-900 text-base leading-snug mb-2 group-hover:text-blue-600 transition-colors line-clamp-2">
            {article.title}
          </h3>
          {article.excerpt && (
            <p className="text-sm text-slate-700 line-clamp-3 flex-1 mb-4">{article.excerpt}</p>
          )}
          <div className="flex items-center justify-between mt-auto pt-3 border-t border-slate-100">
            <span className="text-xs text-slate-600">{date}</span>
            <ReadTimeBadge minutes={mins} />
          </div>
        </div>
      </div>
    </Link>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function BlogList() {
  const [activeCategory, setActiveCategory] = useState('All');

  useEffect(() => {
    setPageSEO({
      title: 'Blog - GenReady | AI Readiness Insights & Guides',
      description:
        'Practical advice on AI content visibility, crawler behaviour, structured data, and how to get your website cited by ChatGPT, Perplexity, and Google AI Overviews.',
      path: '/blog',
    });
  }, []);

  const { data, isLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/articles', 'blog'],
    queryFn: async () => {
      const res = await fetch('/api/articles?category=blog');
      if (!res.ok) throw new Error('Failed to fetch');
      return res.json();
    },
  });

  const articles = data?.articles ?? [];

  // Derive categories from all articles and build filter tabs
  const categories = useMemo(() => {
    const cats = Array.from(new Set(articles.map(deriveCategory)));
    return ['All', ...cats];
  }, [articles]);

  const filtered = useMemo(() => {
    if (activeCategory === 'All') return articles;
    return articles.filter((a) => deriveCategory(a) === activeCategory);
  }, [articles, activeCategory]);

  const hero = filtered[0] ?? null;
  const rest = filtered.slice(1);

  return (
    <div className="min-h-screen bg-slate-50">
      <Header />

      {/* ── Page header ───────────────────────────────────────────────────── */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12">
          <div className="flex items-center gap-3 mb-2">
            <BookOpen className="w-6 h-6 text-blue-700" />
            <span className="text-sm font-semibold text-blue-700 uppercase tracking-wide">
              Blog
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-2">Insights & Guides</h1>
          <p className="text-slate-700 max-w-xl">
            Practical advice on AI content visibility, crawler behaviour, and how to improve your
            GenReady score.
          </p>
        </div>
      </div>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-10">
        {/* ── Category filter tabs ─────────────────────────────────────────── */}
        {!isLoading && categories.length > 1 && (
          <div className="flex gap-2 flex-wrap mb-4">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all border
                  ${
                    activeCategory === cat
                      ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                  }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        {/* ── Loading ──────────────────────────────────────────────────────── */}
        {isLoading && (
          <div className="text-center py-20 text-slate-600">
            <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            Loading posts…
          </div>
        )}

        {/* ── Empty ────────────────────────────────────────────────────────── */}
        {!isLoading && filtered.length === 0 && (
          <div className="text-center py-20 text-slate-600">
            <BookOpen className="w-10 h-10 mx-auto mb-3 text-slate-400" />
            <p className="font-medium text-slate-700">
              {activeCategory === 'All'
                ? 'No posts published yet.'
                : `No posts in "${activeCategory}" yet.`}
            </p>
            {activeCategory !== 'All' && (
              <button
                onClick={() => setActiveCategory('All')}
                className="mt-2 text-sm text-blue-700 hover:underline"
              >
                View all posts
              </button>
            )}
          </div>
        )}

        {/* ── Hero post ────────────────────────────────────────────────────── */}
        {hero && <HeroCard article={hero} />}

        {/* ── Grid of remaining posts ──────────────────────────────────────── */}
        {rest.length > 0 && (
          <div className="grid sm:grid-cols-2 gap-5">
            {rest.map((article) => (
              <BlogCard key={article.id} article={article} />
            ))}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
