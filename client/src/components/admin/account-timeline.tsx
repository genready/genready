import type { JSX } from 'react';
import { useQuery } from '@tanstack/react-query';

/** One item of GET /api/admin/analytics/accounts/:id/timeline. */
export interface TimelineItem {
  at: string;
  kind: 'event' | 'history' | 'scan' | 'api';
  name: string;
  detail: string | null;
}

const COLORS: Record<TimelineItem['kind'], string> = {
  event: 'text-slate-800',
  history: 'font-semibold text-blue-700',
  scan: 'font-semibold text-slate-900',
  api: 'text-slate-500',
};

function Day({ day, items }: { day: string; items: TimelineItem[] }) {
  return (
    <section>
      <h3 className="sticky top-0 bg-background py-1 text-sm font-semibold">{day}</h3>
      <ul className="text-sm">
        {items.map((item, i) => (
          <li key={`${item.at}:${i}`} className="flex gap-3 border-t py-1">
            <time dateTime={item.at} className="tabular-nums text-slate-500">
              {item.at.slice(11, 16)}
            </time>
            <span className={COLORS[item.kind]}>{item.name}</span>
            {item.detail && <span className="min-w-0 break-all">{item.detail}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What one account did, the newest first. The times are UTC. */
export function AccountTimeline({ userId }: { userId: string }): JSX.Element {
  const { data, isError } = useQuery<{ items: TimelineItem[] }>({
    queryKey: [`/api/admin/analytics/accounts/${userId}/timeline`],
  });
  if (isError) return <p className="text-sm text-red-600">Could not load the timeline.</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (data.items.length === 0)
    return <p className="text-sm text-slate-500">No activity recorded.</p>;

  const days = [...new Set(data.items.map((item) => item.at.slice(0, 10)))];
  return (
    <div className="max-h-[60vh] space-y-3 overflow-auto">
      {days.map((day) => (
        <Day key={day} day={day} items={data.items.filter((item) => item.at.startsWith(day))} />
      ))}
    </div>
  );
}
