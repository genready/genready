import { useQuery } from '@tanstack/react-query';
import { useParams, useLocation, Link } from 'wouter';
import { useEffect, useState, useRef, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  HelpCircle,
  ChevronRight,
  BookOpen,
  ThumbsUp,
  ThumbsDown,
  List,
  Clock,
  Twitter,
  Linkedin,
  Link2,
  Check,
  Share2,
  User,
} from 'lucide-react';
import { Footer } from '@/components/footer';
import { Header } from '@/components/header';
import { setCanonical } from '@/lib/seo';
import { BASE_URL } from '@shared/pageMeta';
import { articleListUrl } from '@shared/articleList';
import { getHelpNeighbors } from '@shared/helpCategories';
import { trackEvent } from '@/lib/analytics';
import { scrollToHash } from '@/lib/scroll-to-hash';
import { JsonLd } from '@/components/json-ld';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Article {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt: string | null;
  category: 'blog' | 'help';
  helpCategory?: string | null;
  helpOrder?: number;
  status: 'draft' | 'published';
  authorId: string | null;
  featuredImage: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ArticlesResponse {
  articles: Article[];
  total: number;
}

interface Heading {
  id: string;
  text: string;
  level: number;
}

// ── Utilities ─────────────────────────────────────────────────────────────────

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// An H2/H3 element. The attributes part skips quoted values, so a '>' inside
// one does not end the tag (security audit run-2: the old [^>]* turned the
// rest of the value into live markup).
const HEADING_SOURCE = `<h([23])((?:[^>"']|"[^"]*"|'[^']*')*)>([\\s\\S]*?)<\\/h[23]>`;

/** The id that a heading has already, for example <h2 id="cloudflare">. Skips quoted values too. */
const OWN_ID = /^(?:[^"']|"[^"]*"|'[^']*')*?\sid="([^"]+)"/i;

/** Parse H2/H3 from HTML, return the headings with their own or a generated id, each id once */
function extractHeadings(html: string): Heading[] {
  const headings = [...html.matchAll(new RegExp(HEADING_SOURCE, 'gi'))].map((m) => ({
    level: parseInt(m[1]),
    text: m[3].replace(/<[^>]+>/g, '').trim(),
    own: OWN_ID.exec(m[2])?.[1],
  }));
  // The own ids come first: a generated id must not repeat one that stands later on the page.
  const used = new Set(headings.map((h) => h.own));
  return headings.map(({ level, text, own }) => {
    if (own) return { level, text, id: own };
    const base = slugify(text);
    let id = base;
    for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return { level, text, id };
  });
}

/** Write the ids of `extractHeadings` into the same HTML. A heading with its own id stays. */
function injectIds(html: string, headings: Heading[]): string {
  let index = 0;
  return html.replace(new RegExp(HEADING_SOURCE, 'gi'), (match, level, attrs, inner) => {
    const { id } = headings[index++];
    return OWN_ID.test(attrs) ? match : `<h${level}${attrs} id="${id}">${inner}</h${level}>`;
  });
}

// ── Read time ─────────────────────────────────────────────────────────────────

function calcReadTime(html: string): number {
  const words = html
    .replace(/<[^>]+>/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1).length;
  return Math.max(1, Math.ceil(words / 200));
}

// ── Share buttons ─────────────────────────────────────────────────────────────

function ShareButtons({
  title,
  compact = false,
  dark = false,
}: {
  title: string;
  compact?: boolean;
  dark?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [location] = useLocation();
  const url = `${BASE_URL}${location}`;
  const encoded = encodeURIComponent(url);
  const text = encodeURIComponent(title);

  const copyLink = () => {
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  if (compact) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-xs text-slate-600 font-medium flex items-center gap-1">
          <Share2 className="w-3 h-3" /> Share
        </span>
        <a
          href={`https://twitter.com/intent/tweet?text=${text}&url=${encoded}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex max-md:h-11 max-md:w-11 items-center justify-center p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-[#1DA1F2] transition-colors"
          title="Share on X / Twitter"
        >
          <Twitter className="w-3.5 h-3.5" />
        </a>
        <a
          href={`https://www.linkedin.com/sharing/share-offsite/?url=${encoded}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex max-md:h-11 max-md:w-11 items-center justify-center p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-[#0077B5] transition-colors"
          title="Share on LinkedIn"
        >
          <Linkedin className="w-3.5 h-3.5" />
        </a>
        <button
          onClick={copyLink}
          className="inline-flex max-md:h-11 max-md:w-11 items-center justify-center p-1.5 rounded-md hover:bg-slate-100 text-slate-500 hover:text-emerald-600 transition-colors"
          title="Copy link"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-emerald-500" />
          ) : (
            <Link2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>
    );
  }

  const btnBase = dark ? 'border-slate-500 text-white' : 'border-slate-200 text-slate-600';

  return (
    <div className="flex items-center gap-3">
      <a
        href={`https://twitter.com/intent/tweet?text=${text}&url=${encoded}`}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex items-center gap-2 px-4 py-2 max-md:min-h-11 rounded-lg border text-sm font-medium transition-all ${btnBase} hover:border-[#1DA1F2] hover:text-[#1DA1F2] ${dark ? 'hover:bg-white/10' : 'hover:bg-blue-50'}`}
      >
        <Twitter className="w-4 h-4" /> Share on X
      </a>
      <a
        href={`https://www.linkedin.com/sharing/share-offsite/?url=${encoded}`}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex items-center gap-2 px-4 py-2 max-md:min-h-11 rounded-lg border text-sm font-medium transition-all ${btnBase} hover:border-[#0077B5] hover:text-[#0077B5] ${dark ? 'hover:bg-white/10' : 'hover:bg-blue-50'}`}
      >
        <Linkedin className="w-4 h-4" /> LinkedIn
      </a>
      <button
        onClick={copyLink}
        className={`flex items-center gap-2 px-4 py-2 max-md:min-h-11 rounded-lg border text-sm font-medium transition-all ${btnBase} hover:border-emerald-400 ${dark ? 'hover:text-emerald-400 hover:bg-white/10' : 'hover:text-emerald-600 hover:bg-emerald-50'}`}
      >
        {copied ? (
          <>
            <Check className={`w-4 h-4 ${dark ? 'text-emerald-400' : 'text-emerald-500'}`} />{' '}
            Copied!
          </>
        ) : (
          <>
            <Link2 className="w-4 h-4" /> Copy link
          </>
        )}
      </button>
    </div>
  );
}

// ── Author card ───────────────────────────────────────────────────────────────

function AuthorCard() {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm">
      <div className="flex items-start gap-4">
        <div className="w-12 h-12 rounded-full bg-primary flex items-center justify-center flex-shrink-0">
          <User className="w-6 h-6 text-white" />
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-1">
            Written by
          </p>
          <h3 className="font-bold text-slate-900 text-base">GenReady Team</h3>
          <p className="text-sm text-slate-700 mt-1 leading-relaxed">
            We help website owners understand how AI crawlers see their content - and how to improve
            it. Follow us for practical AI readiness tips.
          </p>
          <a
            href="https://genready.ai"
            className="inline-block mt-2 text-xs font-medium text-blue-600 hover:underline"
          >
            genready.ai →
          </a>
        </div>
      </div>
    </div>
  );
}

// ── SEO helpers ───────────────────────────────────────────────────────────────

function ArticleJsonLd({ article }: { article: Article }) {
  const [location] = useLocation();
  const category = location.startsWith('/help') ? 'help' : 'blog';
  const data = {
    '@context': 'https://schema.org',
    '@type': article.category === 'blog' ? 'BlogPosting' : 'Article',
    headline: article.metaTitle || article.title,
    description: article.metaDescription || article.excerpt || '',
    image: article.featuredImage || undefined,
    datePublished: article.publishedAt || article.createdAt,
    dateModified: article.updatedAt,
    author: { '@type': 'Organization', name: 'GenReady' },
    publisher: { '@type': 'Organization', name: 'GenReady' },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': `https://genready.ai/${category}/${article.slug}`,
    },
  };
  return <JsonLd data={data} />;
}

// The visible breadcrumb also shows the help category, but it links to an
// anchor on /help. Search engines drop the fragment, so as a structured-data
// item it would duplicate the Help Center crumb; it stays out until categories
// have pages of their own.
function BreadcrumbJsonLd({ article }: { article: Article }) {
  const [location] = useLocation();
  const isHelp = location.startsWith('/help');
  const data = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://genready.ai' },
      {
        '@type': 'ListItem',
        position: 2,
        name: isHelp ? 'Help Center' : 'Blog',
        item: `https://genready.ai/${isHelp ? 'help' : 'blog'}`,
      },
      { '@type': 'ListItem', position: 3, name: article.title },
    ],
  };
  return <JsonLd data={data} />;
}

function ArticleMeta({ article }: { article: Article }) {
  const [location] = useLocation();
  useEffect(() => {
    const title = article.metaTitle || article.title;
    const desc = article.metaDescription || article.excerpt || '';
    const category = location.startsWith('/help') ? 'help' : 'blog';
    document.title = title;
    setCanonical(`/${category}/${article.slug}`);
    const upsert = (attr: string, value: string, key = 'name') => {
      let el = document.querySelector(`meta[${key}="${attr}"]`) as HTMLMetaElement | null;
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(key, attr);
        document.head.appendChild(el);
      }
      el.setAttribute('content', value);
    };
    upsert('description', desc);
    upsert('og:title', title, 'property');
    upsert('og:description', desc, 'property');
    upsert('og:url', `https://genready.ai/${category}/${article.slug}`, 'property');
    upsert('og:type', 'article', 'property');
    upsert('twitter:card', 'summary_large_image');
    upsert('twitter:title', title);
    upsert('twitter:description', desc);
    return () => {
      document.title = 'GenReady';
    };
  }, [article, location]);
  return null;
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function ArticlePage() {
  const params = useParams();
  const [location] = useLocation();
  const slug = params.slug;
  const category = location.startsWith('/blog') ? 'blog' : 'help';
  const isHelp = category === 'help';

  // Reading progress
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const scrolled = doc.scrollTop || document.body.scrollTop;
      const total = doc.scrollHeight - doc.clientHeight;
      setProgress(total > 0 ? Math.min(100, (scrolled / total) * 100) : 0);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Active ToC heading
  const [activeId, setActiveId] = useState('');
  const observerRef = useRef<IntersectionObserver | null>(null);

  // "Was this helpful?" state
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(null);

  // Mobile ToC toggle
  const [tocOpen, setTocOpen] = useState(false);

  // Article data
  const {
    data: article,
    isLoading,
    error,
  } = useQuery<Article>({
    queryKey: ['/api/articles', category, slug],
    queryFn: async () => {
      const res = await fetch(`/api/articles/${category}/${slug}`);
      if (!res.ok) throw new Error(res.status === 404 ? 'Article not found' : 'Failed to fetch');
      return res.json();
    },
    enabled: !!slug,
  });

  // All articles in the same category (for related / more from blog)
  const { data: allArticlesData } = useQuery<ArticlesResponse>({
    queryKey: ['/api/articles', category],
    queryFn: async () => {
      const res = await fetch(articleListUrl(category));
      if (!res.ok) throw new Error('Failed to fetch');
      return res.json();
    },
  });

  const allArticles = allArticlesData?.articles ?? [];
  // Help articles navigate within their category: the same grouping and
  // order as /help, so "In this section" and prev/next match the index.
  const neighbors =
    isHelp && slug
      ? getHelpNeighbors(allArticles, slug)
      : { category: null, siblings: [], previous: null, next: null };

  // Derived: headings + processed HTML
  const headings: Heading[] = article ? extractHeadings(article.content) : [];
  const processedHtml = article ? injectIds(article.content, headings) : '';

  const sendFeedback = (helpful: boolean) => {
    setFeedback(helpful ? 'up' : 'down');
    if (slug) trackEvent('help_feedback', { slug, helpful });
  };

  // Intersection observer for ToC active state
  useEffect(() => {
    if (!headings.length) return;
    observerRef.current?.disconnect();
    observerRef.current = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length > 0) setActiveId(visible[0].target.id);
      },
      { rootMargin: '-10% 0% -60% 0%', threshold: 0 },
    );
    headings.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observerRef.current!.observe(el);
    });
    return () => observerRef.current?.disconnect();
  }, [processedHtml, headings.length]);

  // Links such as /help/<slug>#platform-guides land on the anchor, not the top.
  useEffect(() => {
    if (processedHtml) scrollToHash(window.location.hash);
  }, [processedHtml]);

  // ── Loading ────────────────────────────────────────────────────────────────
  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-center text-slate-500">
          <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          Loading…
        </div>
      </div>
    );
  }

  // ── Error ──────────────────────────────────────────────────────────────────
  if (error || !article) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Header />
        <main className="max-w-read mx-auto px-4 py-20 text-center">
          <h1 className="text-2xl font-bold text-slate-900 mb-3">Article not found</h1>
          <p className="text-slate-500 mb-6">This article doesn't exist or has been removed.</p>
          <Button asChild>
            <Link href={isHelp ? '/help' : '/blog'}>Back to {isHelp ? 'Help Center' : 'Blog'}</Link>
          </Button>
        </main>
        <Footer />
      </div>
    );
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-slate-50">
      <ArticleMeta article={article} />
      <ArticleJsonLd article={article} />
      <BreadcrumbJsonLd article={article} />

      {/* Reading progress bar */}
      <div className="fixed top-0 left-0 right-0 z-50 h-0.5 bg-slate-100">
        <div
          className="h-full bg-blue-500 transition-all duration-75"
          style={{ width: `${progress}%` }}
        />
      </div>

      <Header />

      {/* Breadcrumb */}
      <div className="border-b border-slate-200 bg-white">
        <nav
          aria-label="Breadcrumb"
          className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center gap-1.5 text-sm text-slate-500 min-w-0"
        >
          <Link href="/" className="hover:text-slate-700 transition-colors">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
          <Link
            href={isHelp ? '/help' : '/blog'}
            className="hover:text-slate-700 transition-colors"
          >
            {isHelp ? 'Help Center' : 'Blog'}
          </Link>
          {neighbors.category && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
              <a
                href={`/help#${neighbors.category.id}`}
                className="hover:text-slate-700 transition-colors whitespace-nowrap"
              >
                {neighbors.category.title}
              </a>
            </>
          )}
          <ChevronRight className="w-3.5 h-3.5 text-slate-300" />
          <span className="text-slate-800 font-medium truncate max-w-xs" aria-current="page">
            {article.title}
          </span>
        </nav>
      </div>

      <main className="max-w-page mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex gap-10">
          {/* ── Article body ──────────────────────────────────────────────── */}
          <div className="flex-1 min-w-0">
            {/* Blog back link (non-help) */}
            {!isHelp && (
              <Button variant="ghost" size="sm" className="mb-6 -ml-2" asChild>
                <Link href="/blog">
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to Blog
                </Link>
              </Button>
            )}

            <article className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              {article.featuredImage && (
                <div className="aspect-video overflow-hidden">
                  <img
                    src={article.featuredImage}
                    alt={article.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div className="p-6 sm:p-8 lg:p-10">
                {/* Meta */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 mb-4">
                  {isHelp ? (
                    <HelpCircle className="w-3.5 h-3.5" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5" />
                  )}
                  <span className="font-medium">
                    {isHelp ? (neighbors.category?.title ?? 'Help Center') : 'Blog'}
                  </span>
                  <span>•</span>
                  <Calendar className="w-3.5 h-3.5" />
                  <span>
                    {new Date(article.publishedAt || article.createdAt).toLocaleDateString(
                      'en-US',
                      {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric',
                        timeZone: 'UTC',
                      },
                    )}
                  </span>
                  {!isHelp && (
                    <>
                      <span>•</span>
                      <Clock className="w-3.5 h-3.5" />
                      <span>{calcReadTime(article.content)} min read</span>
                    </>
                  )}
                </div>

                {/* Title */}
                <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-4 leading-tight">
                  {article.title}
                </h1>

                {/* Share row - blog only, compact version under title */}
                {!isHelp && (
                  <div className="flex items-center justify-between mb-4 pb-4 border-b border-slate-100">
                    <span className="text-xs text-slate-600">Share this article</span>
                    <ShareButtons title={article.title} compact />
                  </div>
                )}

                {/* Excerpt */}
                {article.excerpt && (
                  <p className="text-base text-slate-700 mb-8 pb-8 border-b border-slate-100 leading-relaxed">
                    {article.excerpt}
                  </p>
                )}

                {/* Mobile ToC toggle */}
                {headings.length > 1 && (
                  <button
                    onClick={() => setTocOpen((v) => !v)}
                    className="lg:hidden flex items-center gap-2 text-sm font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 max-md:min-h-11 mb-6 w-full"
                  >
                    <List className="w-4 h-4" />
                    {tocOpen ? 'Hide' : 'Show'} table of contents
                  </button>
                )}
                {tocOpen && headings.length > 1 && (
                  <div className="lg:hidden mb-6 bg-slate-50 border border-slate-200 rounded-xl p-4">
                    <TocList headings={headings} activeId={activeId} />
                  </div>
                )}

                {/* Content */}
                <div
                  className="prose prose-slate max-w-none
                    prose-headings:font-semibold prose-headings:text-slate-900
                    prose-h2:text-xl prose-h3:text-base
                    prose-p:text-slate-700 prose-p:leading-relaxed
                    prose-a:text-blue-600 prose-a:no-underline hover:prose-a:underline
                    prose-strong:text-slate-900
                    prose-code:text-blue-700 prose-code:bg-blue-50 prose-code:rounded prose-code:px-1 prose-code:text-sm prose-code:before:content-none prose-code:after:content-none
                    prose-pre:bg-slate-900 prose-pre:text-slate-100 prose-pre:rounded-lg prose-pre:p-4 prose-pre:text-sm prose-pre:leading-relaxed
                    [&_pre_code]:text-slate-100 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:rounded-none [&_pre_code]:text-sm
                    prose-blockquote:border-l-blue-400 prose-blockquote:bg-blue-50 prose-blockquote:rounded-r-lg prose-blockquote:py-1
                    prose-table:text-sm prose-th:bg-slate-50 prose-th:font-semibold
                    prose-img:rounded-xl"
                  dangerouslySetInnerHTML={{ __html: processedHtml }}
                />
              </div>
            </article>

            {/* ── Previous / next in this help section ──────────────────────── */}
            {(neighbors.previous || neighbors.next) && (
              <nav
                aria-label={`More in ${neighbors.category?.title ?? 'this section'}`}
                className="mt-6 grid gap-3 sm:grid-cols-2"
              >
                {neighbors.previous ? (
                  <PrevNextLink article={neighbors.previous} direction="previous" />
                ) : (
                  <span className="hidden sm:block" />
                )}
                {neighbors.next && <PrevNextLink article={neighbors.next} direction="next" />}
              </nav>
            )}

            {/* ── Section list on small screens (the sidebar is desktop-only) ── */}
            {neighbors.category && neighbors.siblings.length > 1 && (
              <div className="lg:hidden mt-6 bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
                <SectionArticleList
                  title={neighbors.category.title}
                  articles={neighbors.siblings}
                  currentSlug={article.slug}
                />
              </div>
            )}

            {/* ── Feedback / Share ──────────────────────────────────────────── */}
            {isHelp ? (
              /* Help: Was this helpful? */
              <div className="mt-6 bg-white border border-slate-200 rounded-xl p-6 text-center shadow-sm">
                {feedback === null ? (
                  <>
                    <p className="text-sm font-medium text-slate-700 mb-4">
                      Was this article helpful?
                    </p>
                    <div className="flex items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => sendFeedback(true)}
                        className="flex items-center gap-2 px-5 py-2 max-md:min-h-11 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 transition-all"
                      >
                        <ThumbsUp className="w-4 h-4" /> Yes, helpful
                      </button>
                      <button
                        type="button"
                        onClick={() => sendFeedback(false)}
                        className="flex items-center gap-2 px-5 py-2 max-md:min-h-11 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700 transition-all"
                      >
                        <ThumbsDown className="w-4 h-4" /> Not really
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="text-sm text-slate-700">
                    {feedback === 'up' ? (
                      <span>
                        👍 Glad it helped!{' '}
                        <Link href="/help" className="text-blue-600 hover:underline">
                          Browse more articles →
                        </Link>
                      </span>
                    ) : (
                      <span>
                        Thanks for the feedback.{' '}
                        <a
                          href="mailto:support@genready.ai"
                          className="text-blue-600 hover:underline"
                        >
                          Email us
                        </a>{' '}
                        if we can do better.
                      </span>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Blog: Enjoyed this? Share it */
              <div className="mt-6 bg-gradient-to-br from-slate-800 to-slate-900 rounded-xl p-6 text-white shadow-sm">
                <p className="font-semibold text-base mb-1">Found this useful?</p>
                <p className="text-slate-300 text-sm mb-5">
                  Share it with someone who's trying to improve their AI visibility.
                </p>
                <ShareButtons title={article.title} dark />
              </div>
            )}

            {/* ── Author card (blog only) ───────────────────────────────────── */}
            {!isHelp && (
              <div className="mt-6">
                <AuthorCard />
              </div>
            )}

            {/* Back link */}
            <div className="mt-6">
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 text-slate-500 hover:text-slate-700"
                asChild
              >
                <Link href={isHelp ? '/help' : '/blog'}>
                  <ArrowLeft className="w-4 h-4 mr-2" />
                  Back to {isHelp ? 'Help Center' : 'Blog'}
                </Link>
              </Button>
            </div>
          </div>

          {/* ── Sidebar (desktop only) ────────────────────────────────────── */}
          <aside className="hidden lg:block w-56 xl:w-64 flex-shrink-0">
            <div className="sticky top-8 space-y-6">
              {/* Table of Contents */}
              {headings.length > 1 && (
                <div>
                  <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-3 flex items-center gap-2">
                    <List className="w-3.5 h-3.5" /> On this page
                  </p>
                  <TocList headings={headings} activeId={activeId} />
                </div>
              )}

              {/* Help: the rest of this article's section */}
              {neighbors.category && neighbors.siblings.length > 1 && (
                <div>
                  {headings.length > 1 && <div className="border-t border-slate-200 mb-6" />}
                  <SectionArticleList
                    title={neighbors.category.title}
                    articles={neighbors.siblings}
                    currentSlug={article.slug}
                  />
                </div>
              )}

              {/* Blog: more posts */}
              {!isHelp &&
                (() => {
                  const related = allArticles.filter((a) => a.slug !== slug).slice(0, 3);
                  if (!related.length) return null;
                  return (
                    <div>
                      {headings.length > 1 && <div className="border-t border-slate-200 mb-6" />}
                      <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-3 flex items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5" /> Related articles
                      </p>
                      <div className="divide-y divide-slate-200">
                        {related.map((rel) => (
                          <Link
                            key={rel.id}
                            href={`/blog/${rel.slug}`}
                            className="group block cursor-pointer py-4 first:pt-0 last:pb-0"
                          >
                            {rel.featuredImage && (
                              <div className="aspect-video rounded-lg overflow-hidden bg-slate-100 mb-2">
                                <img
                                  src={rel.featuredImage}
                                  alt={rel.title}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                />
                              </div>
                            )}
                            <p className="text-xs font-medium text-slate-700 group-hover:text-blue-600 transition-colors leading-snug">
                              {rel.title}
                            </p>
                            <div className="flex items-center gap-1 text-blue-700 text-xs font-medium mt-2">
                              Read <ChevronRight className="w-3 h-3" />
                            </div>
                          </Link>
                        ))}
                      </div>
                    </div>
                  );
                })()}
            </div>
          </aside>
        </div>
      </main>

      <Footer />
    </div>
  );
}

// ── Help section navigation ───────────────────────────────────────────────────

function SectionArticleList({
  title,
  articles,
  currentSlug,
}: {
  title: string;
  articles: Article[];
  currentSlug: string;
}) {
  return (
    <nav aria-label={`In this section: ${title}`}>
      <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-3 flex items-center gap-2">
        <BookOpen className="w-3.5 h-3.5" /> In this section
      </p>
      <p className="text-sm font-medium text-slate-900 mb-2">{title}</p>
      <ul className="space-y-0.5">
        {articles.map((a) => {
          const current = a.slug === currentSlug;
          return (
            <li key={a.id}>
              <Link
                href={`/help/${a.slug}`}
                aria-current={current ? 'page' : undefined}
                className={`block max-md:flex max-md:min-h-11 max-md:items-center rounded px-2 py-1.5 -mx-2 text-xs leading-snug transition-colors ${
                  current
                    ? 'bg-blue-50 text-blue-700 font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {a.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function PrevNextLink({
  article,
  direction,
}: {
  article: Article;
  direction: 'previous' | 'next';
}) {
  const isNext = direction === 'next';
  return (
    <Link
      href={`/help/${article.slug}`}
      rel={isNext ? 'next' : 'prev'}
      className={`group flex flex-col gap-1 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-colors hover:border-blue-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
        isNext ? 'sm:col-start-2 sm:text-right' : ''
      }`}
    >
      <span
        className={`flex items-center gap-1 text-xs font-medium text-slate-500 ${
          isNext ? 'sm:justify-end' : ''
        }`}
      >
        {isNext ? null : <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />}
        {isNext ? 'Next' : 'Previous'}
        {isNext ? <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" /> : null}
      </span>
      <span className="text-sm font-medium text-slate-900 group-hover:text-blue-600 transition-colors leading-snug">
        {article.title}
      </span>
    </Link>
  );
}

// ── Table of contents ─────────────────────────────────────────────────────────

function TocList({ headings, activeId }: { headings: Heading[]; activeId: string }) {
  const scrollTo = useCallback((id: string) => {
    const el = document.getElementById(id);
    if (el) {
      const y = el.getBoundingClientRect().top + window.scrollY - 80;
      window.scrollTo({ top: y, behavior: 'smooth' });
    }
  }, []);

  return (
    <nav className="space-y-0.5">
      {headings.map(({ id, text, level }) => {
        const active = activeId === id;
        return (
          <button
            key={id}
            onClick={() => scrollTo(id)}
            className={`block w-full text-left text-xs py-1.5 max-md:min-h-11 rounded transition-colors
              ${level === 3 ? 'pl-4' : 'pl-0'}
              ${active ? 'text-blue-600 font-semibold' : 'text-slate-600 hover:text-slate-900'}`}
          >
            {active && (
              <span className="inline-block w-1 h-1 rounded-full bg-blue-500 mr-1.5 mb-0.5" />
            )}
            {text}
          </button>
        );
      })}
    </nav>
  );
}
