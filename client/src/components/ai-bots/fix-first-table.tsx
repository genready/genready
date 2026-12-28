/**
 * "Fix these first": the pages that bots visit and that have a known problem, or that GenReady
 * never scanned. Below 1024 px each row is a small block: 5 columns do not fit next to the
 * sidebar. The roles are written out: Safari drops them when CSS changes the display.
 */
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import type { AiBotPage } from '@shared/aiBotTypes';
import { appReportPath } from '@/lib/app-paths';
import { botNames, COPY, pagesCaption, problemText } from '@/lib/ai-bots';
import { formatCount } from '@shared/numberText';
import { pagePath } from '@/lib/page-path';
import { bodyText, divider, quietText, secondaryButton, strongText } from '../ai-visibility/styles';
import { ScanButton } from './scan-button';

const linkButton = `${secondaryButton} hover:text-slate-700 dark:hover:text-slate-200`;

interface RowProps {
  page: AiBotPage;
  /** The list of open issues. Missing when there is none: no report yet, or the public page. */
  issuesHref?: string;
  /** False for the example on the public page: a button there would do nothing. */
  hasActions?: boolean;
}

function RowAction({ page, path, issuesHref }: RowProps & { path: string }) {
  if (page.problem.kind === 'not_scanned') return <ScanButton url={page.url} path={path} />;
  const label = `${COPY.open} ${path}`;
  if (page.reportId) {
    return (
      <Link
        href={appReportPath(page.reportId)}
        data-button
        aria-label={label}
        className={linkButton}
      >
        {COPY.open}
      </Link>
    );
  }
  // The list has nothing about a page that only gave an error.
  if (page.problem.kind === 'status' || !issuesHref) return null;
  return (
    <Link href={issuesHref} data-button aria-label={label} className={linkButton}>
      {COPY.open}
    </Link>
  );
}

function PageRow({ page, issuesHref, hasActions = true }: RowProps) {
  const path = pagePath(page.url);
  return (
    <tr
      role="row"
      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-b py-3 last:border-0 lg:table-row ${divider}`}
    >
      <td role="cell" className="min-w-0 lg:w-full lg:min-w-[10rem] lg:max-w-0 lg:py-2.5 lg:pr-4">
        <span title={page.url} className={`block break-all font-medium lg:truncate ${strongText}`}>
          {path}
        </span>
      </td>
      <td role="cell" className={`text-right tabular-nums lg:py-2.5 lg:pr-6 ${strongText}`}>
        {formatCount(page.visits)}
        <span className={`lg:hidden ${quietText}`}> {page.visits === 1 ? 'visit' : 'visits'}</span>
      </td>
      <td
        role="cell"
        className={`col-span-2 lg:min-w-[7rem] min-[1200px]:min-w-[8rem] lg:py-2.5 lg:pr-4 ${bodyText}`}
      >
        {botNames(page.bots)}
      </td>
      <td
        role="cell"
        className={`min-w-0 self-center lg:min-w-[12rem] min-[1200px]:min-w-[22.5rem] lg:py-2.5 lg:pr-4 ${bodyText}`}
      >
        {problemText(page.problem)}
      </td>
      {hasActions && (
        <td role="cell" className="text-right lg:py-1.5">
          <RowAction page={page} path={path} issuesHref={issuesHref} />
        </td>
      )}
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

type FixFirstTableProps = Omit<RowProps, 'page'> & { pages: AiBotPage[]; estimated: boolean };

export function FixFirstTable({
  pages,
  estimated,
  issuesHref,
  hasActions = true,
}: FixFirstTableProps) {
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
          className="mt-1 block w-full text-sm lg:mt-3 lg:table"
        >
          <thead role="rowgroup" className="sr-only lg:not-sr-only lg:table-header-group">
            <tr role="row" className={`border-b text-left ${quietText} ${divider}`}>
              <Head className="pr-4">Page</Head>
              <Head className="whitespace-nowrap pr-6 text-right">Visits</Head>
              <Head className="pr-4">Bots</Head>
              <Head className="pr-4">Problem</Head>
              {hasActions && (
                <Head>
                  <span className="sr-only">Action</span>
                </Head>
              )}
            </tr>
          </thead>
          <tbody role="rowgroup" className="block lg:table-row-group">
            {pages.map((page) => (
              <PageRow key={page.url} page={page} issuesHref={issuesHref} hasActions={hasActions} />
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
