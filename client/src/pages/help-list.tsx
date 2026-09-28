import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useState, useMemo, useEffect } from 'react';
import { setPageSEO } from '@/lib/seo';
import {
  Search,
  HelpCircle,
  ChevronRight,
  FileText,
  Shield,
  Mail,
  BookOpen,
  Star,
  Radar,
  AlertTriangle,
  Code2,
  FileCode,
  Bot,
  LayoutList,
  Clock,
  Settings,
  Library,
  type LucideIcon,
} from 'lucide-react';
import { groupHelpArticles, type HelpCategoryId } from '@shared/helpCategories';
import { articleListUrl } from '@shared/articleList';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';

interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  helpCategory: string | null;
  helpOrder: number;
  status: 'draft' | 'published';
  publishedAt: string | null;
  createdAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
}

// ── Category presentation ────────────────────────────────────────────────────
// Which article sits in which category is data (articles.help_category, set in
// the admin editor or the seed definitions). Only the look lives here.

const CATEGORY_STYLE: Record<
  HelpCategoryId,
  { icon: LucideIcon; iconBg: string; iconColor: string }
> = {
  'getting-started': { icon: Star, iconBg: 'bg-blue-100', iconColor: 'text-blue-600' },
  crawlability: { icon: Radar, iconBg: 'bg-orange-100', iconColor: 'text-orange-600' },
  'javascript-rendering': { icon: Code2, iconBg: 'bg-sky-100', iconColor: 'text-sky-600' },
  'machine-readable': { icon: FileCode, iconBg: 'bg-indigo-100', iconColor: 'text-indigo-600' },
  'agent-readiness': { icon: Bot, iconBg: 'bg-teal-100', iconColor: 'text-teal-600' },
  'content-structure': { icon: LayoutList, iconBg: 'bg-violet-100', iconColor: 'text-violet-600' },
  'content-substance': { icon: FileText, iconBg: 'bg-purple-100', iconColor: 'text-purple-600' },
  'trust-authority': { icon: Shield, iconBg: 'bg-emerald-100', iconColor: 'text-emerald-600' },
  freshness: { icon: Clock, iconBg: 'bg-lime-100', iconColor: 'text-lime-700' },
  'using-genready': { icon: Settings, iconBg: 'bg-slate-100', iconColor: 'text-slate-600' },
  troubleshooting: { icon: AlertTriangle, iconBg: 'bg-amber-100', iconColor: 'text-amber-600' },
};

/** Rendered as the "Start here" cards instead of a list section. */
const FEATURED_CATEGORY: HelpCategoryId = 'getting-started';

// ── Component ─────────────────────────────────────────────────────────────────

export default function HelpList() {
  const [query, setQuery] = useState('');

  useEffect(() => {
    setPageSEO({
      title: 'Help Center - GenReady | AI Readiness Analyzer',
      description:
        "Get help with GenReady's AI readiness analysis. Learn how to interpret your scores, improve AI visibility, and optimize for AI search engines.",
      path: '/help',
    });
  }, []);

  const { data, isLoading } = useQuery<ArticlesResponse>({
    queryKey: ['/api/articles', 'help'],
    queryFn: async () => {
      const res = await fetch(articleListUrl('help'));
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
      (a) => a.title.toLowerCase().includes(q) || (a.excerpt ?? '').toLowerCase().includes(q),
    );
  }, [query, articles]);

  const isSearching = query.trim().length > 0;

  const { groups, uncategorized } = useMemo(() => groupHelpArticles(articles), [articles]);
  const featuredArticles = groups.find((g) => g.category.id === FEATURED_CATEGORY)?.articles ?? [];
  const sections = groups.filter((g) => g.category.id !== FEATURED_CATEGORY);

  return (
    <div className="min-h-screen bg-slate-50">
      <Header />

      {/* ── Hero + Search ───────────────────────────────────────────────── */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-blue-100 rounded-2xl mb-5">
            <HelpCircle className="w-7 h-7 text-blue-600" />
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mb-3">Help Center</h1>
          <p className="text-slate-500 mb-8 max-w-xl mx-auto">
            Learn how AI crawlers work, how to optimise your content, and how to interpret your
            GenReady report.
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

        {/* ── Categories ───────────────────────────────────────────────────── */}
        {!isSearching && !isLoading && (
          <section className="space-y-10">
            {sections.map(({ category, articles: categoryArticles }) => {
              const style = CATEGORY_STYLE[category.id];
              return (
                <CategorySection
                  key={category.id}
                  id={category.id}
                  icon={style.icon}
                  iconBg={style.iconBg}
                  iconColor={style.iconColor}
                  title={category.title}
                  description={category.description}
                  articles={categoryArticles}
                />
              );
            })}
            {/* Articles with no category yet. Never hidden: a missing
                category is an editorial fix, not a reason to lose the page. */}
            {uncategorized.length > 0 && (
              <CategorySection
                id="more"
                icon={Library}
                iconBg="bg-slate-100"
                iconColor="text-slate-600"
                title="More articles"
                description="Other guides from the help center"
                articles={uncategorized}
              />
            )}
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

interface CategorySectionProps {
  id: string;
  icon: LucideIcon;
  iconBg: string;
  iconColor: string;
  title: string;
  description: string;
  articles: Article[];
}

function CategorySection({
  id,
  icon: Icon,
  iconBg,
  iconColor,
  title,
  description,
  articles,
}: CategorySectionProps) {
  const headingId = `help-${id}`;
  return (
    <section id={id} aria-labelledby={headingId} className="scroll-mt-24">
      <div className="flex items-center gap-3 mb-4">
        <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${iconBg}`}>
          <Icon className={`w-5 h-5 ${iconColor}`} aria-hidden="true" />
        </div>
        <div>
          <h2 id={headingId} className="font-semibold text-slate-900">
            {title}
          </h2>
          <p className="text-sm text-slate-500">{description}</p>
        </div>
      </div>
      <div className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {articles.map((article) => (
          <ArticleRow key={article.id} article={article} />
        ))}
      </div>
    </section>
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
        <div className="flex items-center gap-1 text-blue-600 text-xs font-medium mt-3">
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
