import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { useState, useMemo, useEffect } from "react";
import { setPageSEO } from "@/lib/seo";
import {
  Search, HelpCircle, ChevronRight, Globe, FileText,
  Shield, Mail, BookOpen, Star, Radar, AlertTriangle, PenTool
} from "lucide-react";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";

interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  status: 'draft' | 'published';
  publishedAt: string | null;
  createdAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
}

// ── Topic groupings ───────────────────────────────────────────────────────────

const TOPICS = [
  {
    id: 'crawlers',
    icon: Globe,
    color: 'bg-blue-50 text-blue-600 border-blue-100',
    iconBg: 'bg-blue-100',
    title: 'Understanding AI Crawlers',
    description: 'How AI bots read websites, what they see, and why JavaScript is a problem',
    slugs: [
      'how-ai-crawlers-read-your-website',
      'why-some-content-is-invisible-to-ai',
      'javascript-rendering-and-ai-crawlers',
      'fixing-javascript-rendering-for-ai-visibility',
    ],
  },
  {
    id: 'content',
    icon: FileText,
    color: 'bg-violet-50 text-violet-600 border-violet-100',
    iconBg: 'bg-violet-100',
    title: 'Content Optimisation',
    description: 'Content quality metrics — density, structure, uniqueness, tone, and more',
    slugs: [
      'information-density-category',
      'why-word-count-affects-ai-readiness',
      'content-structure-category',
      'content-uniqueness-category',
      'quotes-and-statistics-ai-visibility',
      'table-list-density',
      'dom-heading-cleanliness',
      'fluff-bloat-penalty',
      'semantic-cohesion',
      'lexical-diversity-ttr',
    ],
  },
  {
    id: 'authority',
    icon: Shield,
    color: 'bg-emerald-50 text-emerald-600 border-emerald-100',
    iconBg: 'bg-emerald-100',
    title: 'Authority & Trust Signals',
    description: 'Authorship, freshness, citations, factuality, and structured data for AI trust',
    slugs: [
      'why-authorship-matters-for-ai-visibility',
      'content-freshness-and-ai-readiness',
      'freshness-category-help',
      'metadata-freshness',
      'temporal-word-density',
      'factuality-category',
      'outbound-citation-density',
      'entity-to-token-ratio',
      'json-ld-schema',
      'metadata-quality',
    ],
  },
  {
    id: 'tone',
    icon: PenTool,
    color: 'bg-pink-50 text-pink-600 border-pink-100',
    iconBg: 'bg-pink-100',
    title: 'Tone & Voice',
    description: 'How your writing style affects AI perception and audience trust',
    slugs: [
      'tone-analysis',
    ],
  },
  {
    id: 'crawlability',
    icon: Radar,
    color: 'bg-orange-50 text-orange-600 border-orange-100',
    iconBg: 'bg-orange-100',
    title: 'Crawlability & Access',
    description: 'How AI bots access your site — sitemaps, robots.txt, HTTPS, WAF, speed, and more',
    slugs: [
      'ai-content-visibility',
      'xml-sitemap-crawlability',
      'bot-access-rules',
      'https-security',
      'waf-bot-blocking',
      'ttfb-response-time',
      'ai-meta-directives',
      'html-payload-size',
      'paywall-detection',
      'internal-links-crawlability',
    ],
  },
  {
    id: 'troubleshooting',
    icon: AlertTriangle,
    color: 'bg-amber-50 text-amber-600 border-amber-100',
    iconBg: 'bg-amber-100',
    title: 'Troubleshooting',
    description: 'Common errors, report issues, and understanding your scores',
    slugs: [
      'understanding-your-scores',
      'common-errors-explained',
      'report-not-loading',
    ],
  },
];

// Articles pinned at the top — best starting points for new users
const FEATURED_SLUGS = [
  'why-some-content-is-invisible-to-ai',
  'how-ai-crawlers-read-your-website',
  'javascript-rendering-and-ai-crawlers',
];

// ── Component ─────────────────────────────────────────────────────────────────

export default function HelpList() {
  const [query, setQuery] = useState('');

  useEffect(() => {
    setPageSEO({
      title: 'Help Center — GenReady | AI Readiness Analyzer',
      description: 'Get help with GenReady\'s AI readiness analysis. Learn how to interpret your scores, improve AI visibility, and optimize for AI search engines.',
      path: '/help',
    });
  }, []);

  const { data, isLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/articles', 'help'],
    queryFn: async () => {
      const res = await fetch('/api/articles?category=help');
      if (!res.ok) throw new Error('Failed to fetch articles');
      return res.json();
    },
  });

  const articles = data?.articles ?? [];

  // Client-side search across title + excerpt
  const searchResults = useMemo(() => {
    if (!query.trim()) return [];
    const q = query.toLowerCase();
    return articles.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        (a.excerpt ?? '').toLowerCase().includes(q),
    );
  }, [query, articles]);

  const isSearching = query.trim().length > 0;

  const bySlug = useMemo(
    () => Object.fromEntries(articles.map((a) => [a.slug, a])),
    [articles],
  );

  const featuredArticles = FEATURED_SLUGS.map((s) => bySlug[s]).filter(Boolean);

  return (
    <div className="min-h-screen bg-slate-50">
      <Header />

      {/* ── Hero + Search ───────────────────────────────────────────────── */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-blue-100 rounded-2xl mb-5">
            <HelpCircle className="w-7 h-7 text-blue-600" />
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-3">
            Help Center
          </h1>
          <p className="text-slate-500 mb-8 max-w-xl mx-auto">
            Learn how AI crawlers work, how to optimise your content, and how to
            interpret your GenReady report.
          </p>

          {/* Search */}
          <div className="relative max-w-xl mx-auto">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search help articles…"
              className="w-full pl-12 pr-4 py-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-base"
            />
          </div>
        </div>
      </div>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-12 space-y-14">

        {/* ── Search results ─────────────────────────────────────────────── */}
        {isSearching && (
          <section>
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-4">
              {searchResults.length} result{searchResults.length !== 1 ? 's' : ''} for "{query}"
            </h2>
            {searchResults.length === 0 ? (
              <div className="text-center py-12 text-slate-500">
                <Search className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                <p className="font-medium">No articles found</p>
                <p className="text-sm mt-1">Try different keywords, or browse the topics below.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                {searchResults.map((article) => (
                  <ArticleRow key={article.id} article={article} highlight={query} />
                ))}
              </div>
            )}
          </section>
        )}

        {/* ── Loading ─────────────────────────────────────────────────────── */}
        {isLoading && (
          <div className="text-center py-16 text-slate-400">
            <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            Loading articles…
          </div>
        )}

        {/* ── Featured (non-search) ────────────────────────────────────────── */}
        {!isSearching && !isLoading && featuredArticles.length > 0 && (
          <section>
            <SectionHeader icon={Star} label="Start here" />
            <div className="grid sm:grid-cols-3 gap-4">
              {featuredArticles.map((article) => (
                <FeaturedCard key={article.id} article={article} />
              ))}
            </div>
          </section>
        )}

        {/* ── Topics ───────────────────────────────────────────────────────── */}
        {!isSearching && !isLoading && (
          <section className="space-y-10">
            {TOPICS.map((topic) => {
              const topicArticles = topic.slugs.map((s) => bySlug[s]).filter(Boolean);
              if (!topicArticles.length) return null;
              return (
                <div key={topic.id}>
                  {/* Topic header */}
                  <div className="flex items-center gap-3 mb-4">
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${topic.iconBg}`}>
                      <topic.icon className={`w-5 h-5 ${topic.color.split(' ')[1]}`} />
                    </div>
                    <div>
                      <h2 className="font-semibold text-slate-900">{topic.title}</h2>
                      <p className="text-sm text-slate-500">{topic.description}</p>
                    </div>
                  </div>
                  {/* Article list */}
                  <div className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                    {topicArticles.map((article) => (
                      <ArticleRow key={article.id} article={article} />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {/* ── Still need help? ─────────────────────────────────────────────── */}
        {!isLoading && (
          <section className="bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-sm">
            <div className="inline-flex items-center justify-center w-12 h-12 bg-slate-100 rounded-xl mb-4">
              <Mail className="w-6 h-6 text-slate-500" />
            </div>
            <h2 className="font-semibold text-slate-900 text-lg mb-2">Still need help?</h2>
            <p className="text-slate-500 text-sm mb-5 max-w-sm mx-auto">
              Can't find what you're looking for? Our team is happy to help.
            </p>
            <Link href="/support">
              <span className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-700 transition-colors cursor-pointer">
                <Mail className="w-4 h-4" />
                Contact support
              </span>
            </Link>
          </section>
        )}
      </main>

      <Footer />
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SectionHeader({ icon: Icon, label }: { icon: React.FC<any>; label: string }) {
  return (
    <div className="flex items-center gap-2 mb-4">
      <Icon className="w-4 h-4 text-slate-400" />
      <span className="text-sm font-semibold text-slate-500 uppercase tracking-wide">{label}</span>
    </div>
  );
}

function FeaturedCard({ article }: { article: Article }) {
  return (
    <Link href={`/help/${article.slug}`}>
      <div className="group bg-white border border-slate-200 rounded-xl p-5 hover:border-blue-300 hover:shadow-md transition-all cursor-pointer h-full flex flex-col">
        <BookOpen className="w-5 h-5 text-blue-500 mb-3 flex-shrink-0" />
        <h3 className="font-semibold text-slate-900 text-sm mb-2 group-hover:text-blue-600 transition-colors leading-snug">
          {article.title}
        </h3>
        {article.excerpt && (
          <p className="text-xs text-slate-500 line-clamp-2 flex-1">{article.excerpt}</p>
        )}
        <div className="flex items-center gap-1 text-blue-500 text-xs font-medium mt-3">
          Read article <ChevronRight className="w-3 h-3" />
        </div>
      </div>
    </Link>
  );
}

function highlightText(text: string, query: string): React.ReactNode {
  if (!query) return text;
  const idx = text.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="bg-yellow-100 text-yellow-900 rounded px-0.5">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  );
}

function ArticleRow({ article, highlight = '' }: { article: Article; highlight?: string }) {
  return (
    <Link href={`/help/${article.slug}`}>
      <div className="group flex items-center justify-between px-5 py-4 hover:bg-slate-50 cursor-pointer transition-colors">
        <div className="flex-1 min-w-0 pr-4">
          <p className="font-medium text-slate-900 text-sm group-hover:text-blue-600 transition-colors">
            {highlightText(article.title, highlight)}
          </p>
          {article.excerpt && (
            <p className="text-sm text-slate-500 mt-0.5 line-clamp-1">
              {highlightText(article.excerpt, highlight)}
            </p>
          )}
        </div>
        <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-400 flex-shrink-0 transition-colors" />
      </div>
    </Link>
  );
}
