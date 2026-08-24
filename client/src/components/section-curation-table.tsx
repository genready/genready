import { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { SectionSnapshot } from '@shared/sections';
import {
  clampSampleSize,
  defaultSelectedSignatures,
  defaultSampleSizes,
  computeSelectionTotal,
  exceedsPlanCap,
  buildSectionSelectionPayload,
  parseManualUrls,
  displaySkeleton,
  type SectionSelectionPayloadEntry,
} from '../lib/section-curation-utils';

interface Props {
  sections: SectionSnapshot[];
  planCap: number;
  submitting?: boolean;
  onSubmit: (selections: SectionSelectionPayloadEntry[], extraUrls: string[]) => void;
}

// Utility-type sections read as low-signal by default, so they get a muted
// treatment instead of the neutral slate every other page type shares.
function pageTypeAccent(pageType: string): string {
  return pageType === 'utility' ? 'bg-amber-400' : 'bg-blue-500';
}

export function SectionCurationTable({ sections, planCap, submitting, onSubmit }: Props) {
  const [selected, setSelected] = useState<Set<string>>(() => defaultSelectedSignatures(sections));
  const [sizes, setSizes] = useState<Record<string, number>>(() => defaultSampleSizes(sections));
  const [extraUrlsText, setExtraUrlsText] = useState('');

  const extraUrls = useMemo(() => parseManualUrls(extraUrlsText), [extraUrlsText]);

  const total = useMemo(
    () => computeSelectionTotal(sections, selected, sizes, extraUrls.length),
    [sections, selected, sizes, extraUrls],
  );

  const overCap = exceedsPlanCap(total, planCap);

  function toggle(signature: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(signature)) next.delete(signature);
      else next.add(signature);
      return next;
    });
  }

  function setSize(section: SectionSnapshot, raw: string) {
    const clamped = clampSampleSize(raw, section.totalPages);
    setSizes((prev) => ({ ...prev, [section.signature]: clamped }));
  }

  function handleSubmit() {
    if (overCap) return;
    const selections = buildSectionSelectionPayload(sections, selected, sizes);
    if (selections.length === 0 && extraUrls.length === 0) return;
    onSubmit(selections, extraUrls);
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="text-sm font-semibold text-gray-900 mb-1">Sections of your site</div>
        <p className="text-xs text-gray-500 mb-3">
          We grouped your pages by template. Pick which sections to analyze and how many pages to
          sample from each - a handful per section is enough to find template-wide issues.
        </p>

        <div className="rounded-xl border border-gray-200 bg-white shadow-sm divide-y divide-gray-100 overflow-hidden">
          {sections.map((s) => {
            const isOn = selected.has(s.signature);
            return (
              <div
                key={s.signature}
                className={`group flex items-center gap-3 px-3.5 py-3 transition-colors duration-150 ${
                  isOn ? 'bg-white' : 'bg-gray-50/70'
                } hover:bg-blue-50/50 focus-within:bg-blue-50/60`}
              >
                <span
                  aria-hidden
                  className={`h-1.5 w-1.5 shrink-0 rounded-full transition-opacity ${pageTypeAccent(
                    s.pageType,
                  )} ${isOn ? 'opacity-100' : 'opacity-30'}`}
                />
                <input
                  type="checkbox"
                  checked={isOn}
                  onChange={() => toggle(s.signature)}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500/60 focus-visible:ring-offset-1"
                  aria-label={s.label}
                />
                <div className="flex-1 min-w-0">
                  <div
                    className={`text-sm font-semibold truncate transition-colors ${
                      isOn ? 'text-gray-900' : 'text-gray-400'
                    }`}
                  >
                    {s.label}
                  </div>
                  <div
                    className="font-mono text-[11px] uppercase tracking-wide text-gray-400 truncate"
                    title={s.skeleton}
                  >
                    {displaySkeleton(s.skeleton)}
                  </div>
                </div>
                <div className="text-sm tabular-nums text-gray-600 w-16 text-right shrink-0">
                  {s.totalPages.toLocaleString()}
                </div>
                <input
                  type="number"
                  min={0}
                  max={s.totalPages}
                  value={sizes[s.signature] ?? 0}
                  disabled={!isOn}
                  onChange={(e) => setSize(s, e.target.value)}
                  className="w-16 shrink-0 rounded-md border border-gray-300 px-2 py-1 text-sm tabular-nums transition-colors disabled:bg-gray-100 disabled:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                  aria-label={`Sample size for ${s.label}`}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="text-sm font-semibold text-gray-900 mb-1">Add more URLs manually</div>
        <textarea
          value={extraUrlsText}
          onChange={(e) => setExtraUrlsText(e.target.value)}
          placeholder={'https://example.com/pricing'}
          rows={3}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
        {extraUrls.length > 0 && (
          <div className="text-xs text-gray-500 mt-1">{extraUrls.length} queued</div>
        )}
      </div>

      {overCap && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>
            {total.toLocaleString()} pages exceeds your plan limit of {planCap.toLocaleString()}.
            Reduce a sample size or deselect a section.
          </span>
        </div>
      )}

      <div className="flex justify-between items-center">
        <div className="text-sm text-gray-600">
          {total.toLocaleString()} page{total === 1 ? '' : 's'} across {selected.size} section
          {selected.size === 1 ? '' : 's'}
        </div>
        <button
          type="button"
          className="px-5 py-2 rounded-lg bg-blue-600 text-white font-medium transition-colors hover:bg-blue-700 active:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-50 disabled:hover:bg-blue-600"
          disabled={submitting || total === 0 || overCap}
          onClick={handleSubmit}
        >
          {submitting ? 'Starting...' : 'Start analysis'}
        </button>
      </div>
    </div>
  );
}
