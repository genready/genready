import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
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
import { queryTerms, searchHelpArticles } from '@shared/helpSearch';
import { trackEvent } from '@/lib/analytics';
import {
  HELP_SEARCH_CLICK_EVENT,
  HELP_SEARCH_EVENT,
  MIN_LOGGED_QUERY_LENGTH,
  normalizeSearchQuery,
} from '@shared/helpEvents';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Header } from '@/components/header';

interface Article {
  id: string;
  title: string;
  slug: string;
  excerpt: string | null;
  /** Full HTML. The list endpoint returns it, and search reads it. */
  content?: string;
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
  'machine-readable': { icon: FileCode, iconBg: 'bg-blue-100', iconColor: 'text-blue-600' },
  'agent-readiness': { icon: Bot, iconBg: 'bg-teal-100', iconColor: 'text-teal-600' },
  'content-structure': { icon: LayoutList, iconBg: 'bg-blue-100', iconColor: 'text-blue-600' },
  'content-substance': { icon: FileText, iconBg: 'bg-blue-100', iconColor: 'text-blue-600' },
  'trust-authority': { icon: Shield, iconBg: 'bg-emerald-100', iconColor: 'text-emerald-700' },
  freshness: { icon: Clock, iconBg: 'bg-lime-100', iconColor: 'text-lime-700' },
  'using-genready': { icon: Settings, iconBg: 'bg-slate-100', iconColor: 'text-slate-600' },
  troubleshooting: { icon: AlertTriangle, iconBg: 'bg-amber-100', iconColor: 'text-amber-600' },
};

/** Rendered as the "Start here" cards instead of a list section. */
const FEATURED_CATEGORY: HelpCategoryId = 'getting-started';

/** How long typing has to pause before a query counts as a search worth logging. */
const SEARCH_LOG_DELAY_MS = 1200;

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

  // Client-side search over title, report-label aliases, excerpt and body
  const searchResults = useMemo(
    () => (query.trim() ? searchHelpArticles(articles, query) : []),
    [query, articles],
  );
  const highlightTerms = useMemo(() => queryTerms(query), [query]);

  const isSearching = query.trim().length > 0;

  // Log settled searches, so the help center's gaps show up as data: a query
  // with zero results is an article nobody has written yet. Once per distinct
  // query per page view, and only after typing pauses.
  const loggedQueries = useRef(new Set<string>());
  const logSearch = useCallback((normalized: string, results: number) => {
    if (loggedQueries.current.has(normalized)) return;
    loggedQueries.current.add(normalized);
    trackEvent(HELP_SEARCH_EVENT, { query: normalized, results });
  }, []);

  useEffect(() => {
    const normalized = normalizeSearchQuery(query);
    if (isLoading || normalized.length < MIN_LOGGED_QUERY_LENGTH) return;
    if (loggedQueries.current.has(normalized)) return;
    const timer = setTimeout(
      () => logSearch(normalized, searchResults.length),
      SEARCH_LOG_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [query, isLoading, searchResults.length, logSearch]);

  // Which result a search led to. A query that finds articles but never gets a
  // click is one the help center only appears to answer. A fast reader can
  // click before the typing pause elapses, so the search is logged first:
  // every click then has a search to pair with.
  const logResultClick = (slug: string, position: number) => {
    const normalized = normalizeSearchQuery(query);
    if (normalized.length < MIN_LOGGED_QUERY_LENGTH) return;
    logSearch(normalized, searchResults.length);
    trackEvent(HELP_SEARCH_CLICK_EVENT, { query: normalized, slug, position });
  };

  const { groups, uncategorized } = useMemo(() => groupHelpArticles(articles), [articles]);
  const featuredArticles = groups.find((g) => g.category.id === FEATURED_CATEGORY)?.articles ?? [];
  const sections = groups.filter((g) => g.category.id !== FEATURED_CATEGORY);

  return (
    <div className="min-h-screen bg-slate-50">
      <Header />

      {/* ── Hero + Search ───────────────────────────────────────────────── */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-read mx-auto px-4 sm:px-6 lg:px-8 py-14 text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-blue-100 rounded-xl mb-5">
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
              aria-label="Search help articles"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search help articles…"
              className="w-full pl-12 pr-4 py-3.5 rounded-xl border border-slate-200 bg-white text-slate-900 placeholder-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 text-base"
            />
          </div>
          <p className="mt-5 text-slate-600">
            Guides for developers:{' '}
            <Link href="/docs/api" className="underline underline-offset-4">
              API
            </Link>{' '}
            and{' '}
            <Link href="/docs/mcp" className="underline underline-offset-4">
              MCP for AI agents
            </Link>
          </p>
        </div>
      </div>

      <main className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-14">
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
                <p className="text-sm mt-1">
                  Try a term from your report, such as "Filler Words" or "robots.txt".
                </p>
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="mt-4 max-md:min-h-11 text-sm font-medium text-blue-600 hover:text-blue-800 focus:outline-none focus-visible:underline"
                >
                  Clear search and browse all topics
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                {searchResults.map(({ article, snippet }, index) => (
                  <ArticleRow
                    key={article.id}
                    article={article}
                    highlight={highlightTerms}
                    snippet={snippet}
                    onClick={() => logResultClick(article.slug, index + 1)}
                  />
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

        {/* ── Topic jump links ────────────────────────────────────────────── */}
        {!isSearching && !isLoading && sections.length > 0 && (
          <nav aria-label="Help topics" className="-mt-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">
              Browse by topic
            </p>
            <ul className="flex flex-wrap gap-2">
              {sections.map(({ category, articles: categoryArticles }) => {
                const style = CATEGORY_STYLE[category.id];
                const Icon = style.icon;
                return (
                  <li key={category.id}>
                    <a
                      href={`#${category.id}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 max-md:min-h-11 text-sm text-slate-700 shadow-sm transition-colors hover:border-blue-300 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                    >
                      <Icon className={`w-3.5 h-3.5 ${style.iconColor}`} aria-hidden="true" />
                      {category.title}
                      <span className="text-xs text-slate-500">{categoryArticles.length}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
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
          <section className="bg-white border border-slate-200 rounded-xl p-8 text-center shadow-sm">
            <div className="inline-flex items-center justify-center w-12 h-12 bg-slate-100 rounded-xl mb-4">
              <Mail className="w-6 h-6 text-slate-500" />
            </div>
            <h2 className="font-semibold text-slate-900 text-lg mb-2">Still need help?</h2>
            <p className="text-slate-500 text-sm mb-5 max-w-sm mx-auto">
              Can't find what you're looking for? Our team is happy to help.
            </p>
            <Button asChild size="lg">
              <Link href="/support">
                <Mail aria-hidden="true" />
                Contact support
              </Link>
            </Button>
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

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function highlightText(text: string, terms: readonly string[]): React.ReactNode {
  if (terms.length === 0) return text;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  if (parts.length === 1) return text;
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="bg-yellow-100 text-yellow-900 rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

interface ArticleRowProps {
  article: Article;
  highlight?: readonly string[];
  /** Body text around a match that is not visible in the title or excerpt. */
  snippet?: string | null;
  onClick?: () => void;
}

function ArticleRow({ article, highlight = [], snippet = null, onClick }: ArticleRowProps) {
  return (
    <Link href={`/help/${article.slug}`} onClick={onClick}>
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
          {snippet && (
            <p className="text-xs text-slate-500 mt-1 line-clamp-2">
              {highlightText(snippet, highlight)}
            </p>
          )}
        </div>
        <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-blue-400 flex-shrink-0 transition-colors" />
      </div>
    </Link>
  );
}
