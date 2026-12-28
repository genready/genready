import { Link } from 'wouter';
import { ChevronLeft } from 'lucide-react';
import type { BreadcrumbItem } from '@/lib/app-nav';
import { cn } from '@/lib/utils';

/** The way to the open page. A phone has room for one step: the level above. */
export function Breadcrumb({ items }: { items: BreadcrumbItem[] }) {
  if (items.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="text-sm">
      <ol className="flex min-w-0 items-center">
        {items.map(({ label, href }, i) => (
          <li
            key={`${i}-${href}`}
            className={cn(
              'min-w-0 items-center md:flex',
              i === items.length - 2 ? 'flex' : 'hidden',
              i < items.length - 1 && 'md:shrink-0',
            )}
          >
            {i > 0 && (
              <span aria-hidden="true" className="mx-2 hidden text-slate-500 md:inline">
                /
              </span>
            )}
            {href ? (
              <Link href={href} className="flex min-h-11 min-w-0 items-center gap-1 md:min-h-0">
                <ChevronLeft aria-hidden="true" className="h-4 w-4 shrink-0 md:hidden" />
                <span className="truncate">{label}</span>
              </Link>
            ) : (
              <span aria-current="page" className="truncate text-slate-600">
                {label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
