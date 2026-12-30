/** The links around the text of an article: its parts, its section, and the articles before and after it. */
import { useCallback } from 'react';
import { ArrowLeft, ArrowRight, BookOpen } from 'lucide-react';
import { Link } from 'wouter';

interface ArticleLink {
  id: string;
  slug: string;
  title: string;
}

export interface Heading {
  id: string;
  text: string;
  level: number;
}

// ── Help section navigation ───────────────────────────────────────────────────

export function SectionArticleList({
  title,
  articles,
  currentSlug,
}: {
  title: string;
  articles: readonly ArticleLink[];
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

export function PrevNextLink({
  article,
  direction,
}: {
  article: ArticleLink;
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

export function TocList({
  headings,
  activeId,
}: {
  headings: readonly Heading[];
  activeId: string;
}) {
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
