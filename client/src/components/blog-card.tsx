import { Clock } from 'lucide-react';
import { Link } from 'wouter';

/** What a card shows of an article. */
export interface ArticleCard {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  featuredImage: string | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface BlogSubcategory {
  id: string;
  name: string;
  slug: string;
  color: string;
  sortOrder: number;
}

export function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

// Map a subcategory color token (stored in admin) to Tailwind chip classes.
// Literal strings so Tailwind's JIT keeps them in the build.
const COLOR_CLASSES: Record<string, string> = {
  violet: 'bg-sky-100 text-sky-700',
  cyan: 'bg-cyan-100 text-cyan-700',
  amber: 'bg-amber-100 text-amber-700',
  emerald: 'bg-emerald-100 text-emerald-700',
  blue: 'bg-blue-100 text-blue-700',
  pink: 'bg-pink-100 text-pink-700',
  slate: 'bg-slate-100 text-slate-600',
};

function chipClasses(color: string | undefined): string {
  return COLOR_CLASSES[color ?? 'slate'] ?? COLOR_CLASSES.slate;
}

export function ReadTimeBadge({ minutes }: { minutes: number }) {
  return (
    <span className="flex items-center gap-1 text-slate-600 text-xs">
      <Clock className="w-3 h-3" />
      {minutes} min read
    </span>
  );
}

export function CategoryBadge({ subcategory }: { subcategory: BlogSubcategory | null }) {
  if (!subcategory) return null;
  return (
    <span
      className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full ${chipClasses(subcategory.color)}`}
    >
      {subcategory.name}
    </span>
  );
}

/** One article in a grid. The home page shows it without a topic and a reading time. */
export function BlogCard({
  article,
  subcategory = null,
  minutes,
}: {
  article: ArticleCard;
  subcategory?: BlogSubcategory | null;
  minutes?: number;
}) {
  const date = formatDate(article.publishedAt || article.createdAt);

  return (
    <Link href={`/blog/${article.slug}`}>
      <div className="group cursor-pointer bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm hover:shadow-md hover:border-slate-300 transition-all h-full flex flex-col">
        {article.featuredImage && (
          <div className="aspect-video overflow-hidden bg-slate-100 flex-shrink-0">
            <img
              src={article.featuredImage}
              alt={article.title}
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
            />
          </div>
        )}
        <div className="p-5 flex flex-col flex-1">
          {subcategory && (
            <div className="flex items-center gap-2 mb-3">
              <CategoryBadge subcategory={subcategory} />
            </div>
          )}
          <h3 className="font-bold text-slate-900 text-base leading-snug mb-2 group-hover:text-blue-600 transition-colors line-clamp-2">
            {article.title}
          </h3>
          {article.excerpt && (
            <p className="text-sm text-slate-700 line-clamp-3 flex-1 mb-4">{article.excerpt}</p>
          )}
          <div className="flex items-center justify-between mt-auto pt-3 border-t border-slate-100">
            <span className="text-xs text-slate-600">{date}</span>
            {minutes !== undefined && <ReadTimeBadge minutes={minutes} />}
          </div>
        </div>
      </div>
    </Link>
  );
}
