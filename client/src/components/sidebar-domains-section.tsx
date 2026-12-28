import { useMemo } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Loader2, Plus } from 'lucide-react';
import { useDomainsList } from '@/hooks/use-domains';
import { SITES_PATH } from '@/lib/app-paths';
import { buildSidebarDomains, type SidebarDomainItem } from '@/lib/sidebar-domains';
import { getScoreColor } from '@/lib/score-color';
import { cn } from '@/lib/utils';

interface SidebarDomainsSectionProps {
  currentHostname: string | null;
  onAddDomain: () => void;
  onNavigate?: () => void;
  testIdSuffix?: string;
}

function DomainScoreBadge({ score }: { score: number | null }) {
  const base =
    'w-7 h-7 rounded-md text-xs flex items-center justify-center font-bold shrink-0 tabular-nums';
  if (score === null) {
    return (
      <div className={cn(base, 'bg-slate-100 text-slate-400')} aria-label="Not analyzed yet">
        -
      </div>
    );
  }
  return (
    <div className={cn(base, getScoreColor(score))} aria-label={`Site score ${score}`}>
      {score}
    </div>
  );
}

function DomainRow({
  item,
  onNavigate,
  testIdSuffix,
}: {
  item: SidebarDomainItem;
  onNavigate?: () => void;
  testIdSuffix: string;
}) {
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        'flex items-center gap-3 rounded-lg p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300',
        item.isCurrent ? 'bg-blue-50/60 hover:bg-blue-50' : 'hover:bg-slate-50',
      )}
      title={item.isCurrent ? `${item.label} - site this report belongs to` : item.label}
      data-testid={`sidebar-domain-link${testIdSuffix}-${item.id}`}
    >
      <DomainScoreBadge score={item.score} />
      <div className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-slate-700 truncate">{item.label}</span>
        {item.sublabel && (
          <span className="block text-xs text-slate-400 truncate">{item.sublabel}</span>
        )}
      </div>
      {item.isCurrent && (
        <span className="text-[10px] font-semibold uppercase tracking-wide text-blue-600 shrink-0">
          This site
        </span>
      )}
    </Link>
  );
}

export function SidebarDomainsSection({
  currentHostname,
  onAddDomain,
  onNavigate,
  testIdSuffix = '',
}: SidebarDomainsSectionProps) {
  const { data, isLoading, isError } = useDomainsList();
  const { items, total, hasMore } = useMemo(
    () => buildSidebarDomains(data?.domains ?? [], { currentHostname }),
    [data, currentHostname],
  );

  return (
    <section
      className="p-3 border-b border-slate-200"
      aria-labelledby={`sidebar-domains-heading${testIdSuffix}`}
      data-testid={`sidebar-domains${testIdSuffix}`}
    >
      <h3
        id={`sidebar-domains-heading${testIdSuffix}`}
        className="font-semibold text-sm text-slate-700 mb-2"
      >
        Site reports
      </h3>

      {isLoading ? (
        <div className="flex items-center px-2 py-2">
          <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
        </div>
      ) : isError ? (
        <p className="px-2 py-1 text-xs text-slate-500">Failed to load sites</p>
      ) : (
        items.length > 0 && (
          <ul className="space-y-0.5">
            {items.map((item) => (
              <li key={item.id}>
                <DomainRow item={item} onNavigate={onNavigate} testIdSuffix={testIdSuffix} />
              </li>
            ))}
          </ul>
        )
      )}

      {hasMore && (
        <Link
          href={SITES_PATH}
          onClick={onNavigate}
          className="mt-1 flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
          data-testid={`sidebar-domains-view-all${testIdSuffix}`}
        >
          View all ({total})
          <ArrowRight className="h-3 w-3" />
        </Link>
      )}

      <button
        type="button"
        onClick={onAddDomain}
        className="mt-1 w-full flex items-center gap-2 h-9 px-2 rounded-md text-sm font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
        data-testid={`sidebar-add-domain${testIdSuffix}`}
      >
        <Plus className="h-4 w-4" />
        {!isLoading && !isError && total === 0 ? 'Analyze your first site' : 'Analyze a full site'}
      </button>
    </section>
  );
}
