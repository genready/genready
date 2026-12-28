import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface AppPageProps {
  title: string;
  /** One line under the title. */
  intro?: ReactNode;
  /** The one main button of the page. */
  action?: ReactNode;
  /** A page to read or to fill in is narrower than a list. */
  narrow?: boolean;
  children: ReactNode;
}

/**
 * The width and the edges of a page. The left edge is the one of the
 * breadcrumb in layouts/dashboard-layout.tsx.
 */
export function PageWidth({ narrow = false, children }: Pick<AppPageProps, 'narrow' | 'children'>) {
  return (
    <div className="mx-auto w-full max-w-page">
      <div className={cn('px-4 pb-10 pt-5 sm:px-6 md:pt-7 lg:px-8', narrow && 'max-w-read')}>
        {children}
      </div>
    </div>
  );
}

/** A page of the app without a head of its own: the title and the width. */
export function AppPage({ title, intro, action, narrow = false, children }: AppPageProps) {
  return (
    <PageWidth narrow={narrow}>
      <div
        data-testid="page-head"
        className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3"
      >
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
          {intro && <p className="mt-1 max-w-2xl text-slate-600">{intro}</p>}
        </div>
        {action}
      </div>
      {children}
    </PageWidth>
  );
}
