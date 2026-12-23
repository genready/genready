import type { ReactNode } from 'react';
import type { Severity } from '@shared/findings/contract';
import { CLIENT_REPORT_DAYS } from '@shared/ee/agency';
import {
  AUDIT_CATEGORIES,
  AUDIT_SEVERITIES,
  CATEGORY_LABELS,
  type SiteAuditSummary,
} from '@shared/ee/auditSummary';
import { formatDay, plural } from '@/lib/search-console';

export const SEVERITY_LABELS: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

/** The weight of a severity, in a mark that is more than a color: the name is always written. */
const SEVERITY_MARK: Record<Severity, string> = {
  critical: 'border-rose-300 bg-rose-50 text-rose-900',
  high: 'border-orange-300 bg-orange-50 text-orange-900',
  medium: 'border-amber-300 bg-amber-50 text-amber-900',
  low: 'border-slate-300 bg-slate-50 text-slate-700',
};

function Stat({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="min-h-10 text-sm text-slate-600">{label}</dt>
      <dd className="m-0 mt-1">
        <span className="text-4xl font-semibold leading-none tabular-nums tracking-tight">
          {value}
        </span>
        {children}
      </dd>
    </div>
  );
}

/**
 * The change line: "+6 since 20 Nov 2026". None when there is no earlier score.
 * The print pages pass their own date format.
 */
export function changeLine(
  audit: SiteAuditSummary,
  formatDate: (isoDay: string) => string = formatDay,
): string | null {
  const { score, scoreThen, scoreThenAt } = audit;
  if (score === null || scoreThen === null || scoreThenAt === null) return null;
  const since = `since ${formatDate(scoreThenAt)}`;
  const delta = score - scoreThen;
  if (delta === 0) return `No change ${since}`;
  return `${delta > 0 ? '+' : '-'}${Math.abs(delta)} ${since}`;
}

/** Where a rule fails: "3 pages", "1 page", or "Site-wide" (pages is null). Portal and PDF both use it. */
export function pagesLabel(pages: number | null): string {
  return pages === null ? 'Site-wide' : plural(pages, 'page', 'pages');
}

/**
 * The line after the fixes that the list cuts off. None when all are listed.
 * Pages when none of the hidden rules is site-wide ("and 1 more page", "and 4
 * more pages"), else the fixed findings ("and 1 more fix", "and 6 more fixes").
 * The portal and the PDF both use it, so the rule exists once.
 */
export function fixedMoreLine(audit: SiteAuditSummary): string | null {
  const { count, pages } = audit.fixedInPeriodMore;
  if (count === 0) return null;
  return pages === null
    ? `and ${plural(count, 'more fix', 'more fixes')}`
    : `and ${plural(pages, 'more page', 'more pages')}`;
}

export function ReadinessBlock({ audit }: { audit: SiteAuditSummary }) {
  const { score } = audit;
  if (score === null) return <p className="text-slate-600">No scan yet.</p>;
  const change = changeLine(audit);
  return (
    <dl className="grid max-w-xs grid-cols-1">
      <Stat label="AI readiness score" value={String(score)}>
        <span className="ml-1 text-sm font-normal text-slate-500">of 100</span>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
          <div
            className="h-full rounded-full bg-[var(--portal-accent)]"
            style={{ width: `${Math.min(100, Math.max(0, score))}%` }}
          />
        </div>
        {change && <p className="mt-2 text-sm text-slate-600">{change}</p>}
      </Stat>
    </dl>
  );
}

function CountList({ items }: { items: { key: string; label: string; count: number }[] }) {
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-x-6 gap-y-1 p-0 text-sm sm:grid-cols-4">
      {items.map((i) => (
        <li
          key={i.key}
          className="flex items-baseline justify-between gap-2 border-b border-slate-100 py-1"
        >
          <span className="text-slate-600">{i.label}</span>
          <span className="font-semibold tabular-nums text-slate-900">{i.count}</span>
        </li>
      ))}
    </ul>
  );
}

export function IssuesBlock({ audit }: { audit: SiteAuditSummary }) {
  if (audit.open === 0) return <p className="text-slate-600">No open issues.</p>;
  const { topOpen, open } = audit;
  return (
    <div className="space-y-7">
      <p className="text-2xl font-semibold tracking-tight">
        {plural(open, 'open issue', 'open issues')}
      </p>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">By severity</h3>
        <CountList
          items={AUDIT_SEVERITIES.map((s) => ({
            key: s,
            label: SEVERITY_LABELS[s],
            count: audit.bySeverity[s],
          }))}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">By category</h3>
        <CountList
          items={AUDIT_CATEGORIES.map((c) => ({
            key: c,
            label: CATEGORY_LABELS[c],
            count: audit.byCategory[c],
          }))}
        />
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">Most important open issues</h3>
        <ul aria-label="Open issues" className="m-0 list-none space-y-2 p-0 text-sm">
          {topOpen.map((issue, i) => (
            <li
              key={`${issue.ruleId}-${i}`}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
            >
              <span className="min-w-0 break-words font-medium text-slate-900">
                {issue.label}
                <span className="font-normal text-slate-600">
                  {' · '}
                  {pagesLabel(issue.pages)}
                </span>
              </span>
              <span className="flex items-center gap-2 text-slate-600">
                {CATEGORY_LABELS[issue.category]}
                <span
                  className={`rounded border px-1.5 py-0.5 text-xs font-medium ${SEVERITY_MARK[issue.severity]}`}
                >
                  {SEVERITY_LABELS[issue.severity]}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function WorkBlock({ audit }: { audit: SiteAuditSummary }) {
  const { fixedInPeriod, fixedInPeriodTotal, fixedSinceStart, regressions, regressionsOpen } =
    audit;
  const more = fixedMoreLine(audit);
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-3">
        <Stat
          label={`Fixed in the last ${CLIENT_REPORT_DAYS} days`}
          value={String(fixedInPeriodTotal)}
        />
        <Stat label="Fixed since the start" value={String(fixedSinceStart)} />
        <Stat label="Open regressions" value={String(regressionsOpen)} />
      </dl>
      {fixedInPeriod.length === 0 ? (
        <p className="mt-8 border-t border-slate-200 pt-5 text-sm text-slate-600">
          No fixes checked in the last {CLIENT_REPORT_DAYS} days.
        </p>
      ) : (
        <ul
          aria-label={`Fixed in the last ${CLIENT_REPORT_DAYS} days`}
          className="mt-8 list-none space-y-2 border-t border-slate-200 p-0 pt-5 text-sm"
        >
          {fixedInPeriod.map((f) => (
            <li key={f.ruleId} className="break-words">
              <span className="font-medium text-slate-900">{f.label}</span>
              <span className="text-slate-600">
                {' · '}
                {pagesLabel(f.pages)}
                {' · '}
                {formatDay(f.date)}
              </span>
            </li>
          ))}
          {more && <li className="text-slate-600">{more}</li>}
        </ul>
      )}
      {regressions.length > 0 && (
        <ul className="mt-5 list-none space-y-2 border-t border-slate-200 p-0 pt-5 text-sm">
          {regressions.map((r, i) => (
            <li key={`${r.ruleId}-${i}`} className="flex flex-wrap justify-between gap-x-4 gap-y-1">
              <span className="min-w-0 break-words font-medium text-slate-900">
                {r.label}
                <span className="font-normal text-slate-600">
                  {' · '}
                  {pagesLabel(r.pages)}
                </span>
              </span>
              <span className="text-slate-600">
                Back since {formatDay(r.regressedAt.slice(0, 10))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
