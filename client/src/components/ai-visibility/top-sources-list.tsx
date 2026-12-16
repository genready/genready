/** The sites that the answers of the newest week cite most. Host names are data of the AI engines: plain text. */
import { COPY, isOwnHost } from '@/lib/ai-visibility';
import { plural } from '@/lib/search-console';
import type { AiVisibilityOverview } from '@shared/aiVisibilityTypes';
import { bodyText, divider, quietText, strongText } from './ui';

interface TopSourcesListProps {
  sources: AiVisibilityOverview['topSources'];
  hostname: string;
}

export function TopSourcesList({ sources, hostname }: TopSourcesListProps) {
  if (sources.length === 0) return <p className={`text-sm ${quietText}`}>{COPY.noSources}</p>;
  return (
    <ol className="gap-x-10 text-sm sm:columns-2">
      {sources.map(({ host, count }) => (
        <li
          key={host}
          data-testid="aiv-source"
          className={`flex break-inside-avoid items-baseline justify-between gap-4 border-b py-2 ${divider}`}
        >
          <span className={`flex min-w-0 flex-wrap gap-x-2 ${strongText}`}>
            <span className="min-w-0 break-all">{host}</span>
            {isOwnHost(host, hostname) && (
              <span className="whitespace-nowrap rounded bg-blue-50 px-1.5 text-xs font-medium text-blue-800 dark:bg-blue-900/50 dark:text-blue-200">
                Your site
              </span>
            )}
          </span>
          <span className={`shrink-0 tabular-nums ${bodyText}`}>
            {plural(count, 'answer', 'answers')}
          </span>
        </li>
      ))}
    </ol>
  );
}
