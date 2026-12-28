import { useId } from 'react';
import { cn } from '@/lib/utils';

export interface PickerSite {
  id: string;
  hostname: string;
  createdAt: string;
  pausedAt: string | null;
}

export interface SitePickerProps {
  sites: PickerSite[];
  /** How many sites the person keeps. */
  limit: number;
  value: string[];
  onChange: (ids: string[]) => void;
  /** True (default): exactly `limit` is right. False: any count from 1 to `limit` is. */
  exact?: boolean;
}

/** The `limit` oldest sites by creation date: the default pick. */
export function oldestSiteIds(sites: readonly PickerSite[], limit: number): string[] {
  return [...sites]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, limit)
    .map((site) => site.id);
}

/** Pick the sites to keep. Native checkboxes in a fieldset: keyboard and screen readers work as is. */
export function SitePicker({ sites, limit, value, onChange, exact = true }: SitePickerProps) {
  const baseId = useId();
  const picked = new Set(value);
  const toggle = (id: string, checked: boolean) =>
    onChange(
      checked
        ? sites.filter((s) => picked.has(s.id) || s.id === id).map((s) => s.id)
        : value.filter((v) => v !== id),
    );
  const fits = exact ? value.length === limit : value.length >= 1 && value.length <= limit;

  return (
    <fieldset className="rounded-lg border border-slate-200 p-4" data-testid="site-picker">
      <legend className="px-1 text-sm font-medium text-slate-900">
        Keep {limit} of your {sites.length} sites
      </legend>
      <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto">
        {sites.map((site) => {
          const id = `${baseId}-${site.id}`;
          return (
            <li key={site.id}>
              <label
                htmlFor={id}
                className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 max-md:min-h-11 text-sm text-slate-800 hover:bg-slate-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
              >
                <input
                  id={id}
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={picked.has(site.id)}
                  onChange={(e) => toggle(site.id, e.target.checked)}
                />
                <span className="min-w-0 flex-1 truncate">{site.hostname}</span>
                {site.pausedAt && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                    Paused
                  </span>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      <p
        className={cn('mt-2 text-xs', fits ? 'text-slate-500' : 'text-amber-700')}
        aria-live="polite"
      >
        {value.length} of {limit} selected
      </p>
    </fieldset>
  );
}
