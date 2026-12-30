import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';

interface TextPageMainProps {
  title: string;
  /** For example "April 1, 2026". */
  updated: string;
  children: ReactNode;
}

/**
 * The <main> of a page with one long text. The title is inside it: an AI agent gets
 * the Markdown of <main>, and a screen reader can jump there.
 */
export function TextPageMain({ title, updated, children }: TextPageMainProps) {
  return (
    <main className="w-full flex-1">
      <div className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-read px-4 py-12 sm:px-6 lg:px-8">
          <nav
            aria-label="Breadcrumb"
            className="mb-4 flex items-center gap-2 text-sm text-slate-500"
          >
            <Link href="/" className="transition-colors hover:text-slate-700">
              Home
            </Link>
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-slate-300" />
            <span aria-current="page" className="font-medium text-slate-800">
              {title}
            </span>
          </nav>
          <h1 className="mb-2 text-3xl font-bold text-slate-900 sm:text-4xl">{title}</h1>
          <p className="text-sm text-slate-600">Last updated: {updated}</p>
        </div>
      </div>
      <div className="mx-auto max-w-read px-4 py-10 sm:px-6 lg:px-8">{children}</div>
    </main>
  );
}
