/**
 * "Fix these first": the pages that bots visit and that have a known problem, or that GenReady
 * never scanned. On a phone each row is a small block, because 5 columns do not fit. The roles
 * are written out: Safari drops the table roles when CSS changes the display.
 */
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import type { AiBotPage } from '@shared/aiBotTypes';
import { botNames, COPY, pagesCaption, problemText } from '@/lib/ai-bots';
import { formatCount, pagePath } from '@/lib/search-console';
import { bodyText, divider, quietText, secondaryButton, strongText } from '../ai-visibility/ui';
import { ScanButton } from './scan-button';

const linkButton = `${secondaryButton} hover:text-slate-700 dark:hover:text-slate-200`;

function RowAction({ page, path }: { page: AiBotPage; path: string }) {
  if (page.problem.kind === 'not_scanned') return <ScanButton url={page.url} path={path} />;
  const label = `${COPY.open} ${path}`;
  if (page.reportId) {
    return (
      <Link href={`/report/${page.reportId}`} data-button aria-label={label} className={linkButton}>
        {COPY.open}
      </Link>
    );
  }
  // The issues section has nothing about a page that only gave an error.
  if (page.problem.kind === 'status') return null;
  return (
    <a href="#issues-heading" data-button aria-label={label} className={linkButton}>
      {COPY.open}
    </a>
  );
}

function PageRow({ page }: { page: AiBotPage }) {
  const path = pagePath(page.url);
  return (
    <tr
      role="row"
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-b py-3 last:border-0 sm:table-row ${divider}`}
    >
      <td role="cell" className="min-w-0 sm:max-w-[16rem] sm:py-2.5 sm:pr-4">
        <span title={page.url} className={`block break-all font-medium sm:truncate ${strongText}`}>
          {path}
        </span>
      </td>
      <td role="cell" className={`text-right tabular-nums sm:py-2.5 sm:pr-6 ${strongText}`}>
        {formatCount(page.visits)}
        <span className={`sm:hidden ${quietText}`}> {page.visits === 1 ? 'visit' : 'visits'}</span>
      </td>
      <td role="cell" className={`col-span-2 sm:py-2.5 sm:pr-4 ${bodyText}`}>
        {botNames(page.bots)}
      </td>
      <td role="cell" className={`min-w-0 self-center sm:py-2.5 sm:pr-4 ${bodyText}`}>
        {problemText(page.problem)}
      </td>
      <td role="cell" className="text-right sm:py-1.5">
        <RowAction page={page} path={path} />
      </td>
    </tr>
  );
}

function Head({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <th scope="col" role="columnheader" className={`py-2 font-medium ${className}`}>
      {children}
    </th>
  );
}

export function FixFirstTable({ pages, estimated }: { pages: AiBotPage[]; estimated: boolean }) {
  const caption = pagesCaption(estimated);
  return (
    <>
      <h3 id="ai-bots-fix-heading" className={`font-semibold ${strongText}`}>
        {COPY.fixTitle}
      </h3>
      {pages.length > 0 && caption && <p className={`mt-0.5 text-sm ${quietText}`}>{caption}</p>}
      {pages.length === 0 ? (
        <p className={`mt-2 text-sm ${quietText}`}>{COPY.fixNone}</p>
      ) : (
        <table
          role="table"
          aria-labelledby="ai-bots-fix-heading"
          className="mt-1 block w-full text-sm sm:mt-3 sm:table"
        >
          <thead role="rowgroup" className="sr-only sm:not-sr-only sm:table-header-group">
            <tr role="row" className={`border-b text-left ${quietText} ${divider}`}>
              <Head className="pr-4">Page</Head>
              <Head className="whitespace-nowrap pr-6 text-right">Visits</Head>
              <Head className="pr-4">Bots</Head>
              <Head className="pr-4">Problem</Head>
              <Head>
                <span className="sr-only">Action</span>
              </Head>
            </tr>
          </thead>
          <tbody role="rowgroup" className="block sm:table-row-group">
            {pages.map((page) => (
              <PageRow key={page.url} page={page} />
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
