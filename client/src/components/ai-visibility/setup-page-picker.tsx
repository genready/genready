/** Step 1 of the setup: the pages of the site scan that the prompt suggestions come from. */
import { useId, useMemo, useState } from 'react';
import { MAX_SETUP_PAGES } from '@shared/aiTracking';
import { COPY } from '@/lib/ai-visibility';
import { pageLabels, rowsOf } from '@/lib/setup-pages';
import { bodyText, quietText, strongText } from './styles';

interface SetupPagePickerProps {
  hostname: string;
  /** Every page that can be chosen, the most important first. */
  pages: string[];
  selected: string[];
  /** The UTC day of the site scan. */
  day: string | null;
  /** What happened to the choice after a newer scan. */
  notice?: string;
  disabled: boolean;
  /** Gets the selection in the order of `pages`. */
  onChange: (next: string[]) => void;
}

export function SetupPagePicker(props: SetupPagePickerProps) {
  const { hostname, pages, selected, day, notice, disabled, onChange } = props;
  const [query, setQuery] = useState('');
  const hintId = useId();
  // A page whose box was used keeps its row, so a cleared box can be selected again.
  const [used, setUsed] = useState<string[]>([]);
  const { rows, hidden } = useMemo(
    () => rowsOf(pages, query, [...selected, ...used]),
    [pages, query, selected, used],
  );
  const labels = useMemo(() => pageLabels(pages, hostname), [pages, hostname]);
  const max = Math.min(MAX_SETUP_PAGES, pages.length);
  const full = selected.length >= max;
  const hint =
    selected.length === 0 ? COPY.pagesEmpty : full && pages.length > max ? COPY.pagesFull : '';

  const toggle = (url: string) => {
    setUsed((prev) => (prev.includes(url) ? prev : [...prev, url]));
    onChange(pages.filter((page) => selected.includes(page) !== (page === url)));
  };

  return (
    <fieldset aria-describedby={hintId} className="min-w-0 text-sm">
      <legend className={`float-left font-medium ${strongText}`}>{COPY.pagesLegend}</legend>
      <p aria-live="polite" className={`text-right tabular-nums ${quietText}`}>
        {COPY.pagesSelected(selected.length, max)}
      </p>
      {notice && (
        <p role="status" className={`clear-both pt-1 ${bodyText}`}>
          {notice}
        </p>
      )}
      <div className="clear-both mt-2 overflow-hidden rounded-md border border-slate-200 focus-within:border-blue-500 dark:border-slate-700">
        {pages.length > MAX_SETUP_PAGES && (
          <input
            type="search"
            value={query}
            disabled={disabled}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            aria-label={COPY.searchPages}
            placeholder={COPY.searchPages}
            className={`block w-full border-b border-slate-200 bg-transparent px-3 py-2 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 max-md:min-h-11 max-md:text-base dark:border-slate-700 dark:placeholder:text-slate-400 ${strongText}`}
          />
        )}
        <div className="max-h-60 overflow-y-auto overscroll-contain py-1">
          {rows.map((url) => {
            const checked = selected.includes(url);
            const locked = disabled || (full && !checked);
            return (
              <label
                key={url}
                title={url}
                className={`flex items-center gap-3 px-3 py-1.5 max-md:min-h-11 ${
                  locked
                    ? `cursor-not-allowed ${quietText}`
                    : `cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 ${bodyText}`
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={locked}
                  onChange={() => toggle(url)}
                  className="h-4 w-4 shrink-0 accent-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                />
                <span className="min-w-0 break-all">{labels.get(url)}</span>
              </label>
            );
          })}
          {rows.length === 0 && <p className={`px-3 py-1.5 ${quietText}`}>{COPY.noPageFound}</p>}
          {hidden > 0 && <p className={`px-3 py-1.5 ${quietText}`}>{COPY.pagesHidden(hidden)}</p>}
        </div>
      </div>
      <p id={hintId} className={`mt-1.5 ${quietText}`}>
        {[hint, day ? COPY.pagesFrom(day) : ''].filter(Boolean).join(' ')}
      </p>
    </fieldset>
  );
}
