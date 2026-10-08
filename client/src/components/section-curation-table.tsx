import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import type { SectionSnapshot } from '@shared/sections';
import {
  clampSampleSize,
  computeSelectionTotal,
  exceedsPlanCap,
  buildSectionSelectionPayload,
  buildSamplingExplanation,
  computeCoveredPages,
  isAboveSuggestedSample,
  parseManualUrls,
  displaySkeleton,
  fitToPlan,
  removeDroppedSignatures,
  initialCurationState,
  describeFitCoverage,
  describeFitDrops,
  describeZeroSectionBudget,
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
  // Computed once, at mount: if the auto-suggested defaults already exceed
  // planCap, this fits them to the plan so a free user opens curation on a
  // workable plan rather than a red banner and ten inputs to hand-edit down.
  // A no-op for anyone with headroom.
  const [initial] = useState(() => initialCurationState(sections, planCap));

  const [selected, setSelected] = useState<Set<string>>(initial.selected);
  const [sizes, setSizes] = useState<Record<string, number>>(initial.sizes);
  const [extraUrlsText, setExtraUrlsText] = useState('');
  // Non-null whenever the current selection/sizes were produced by a fit
  // (auto-on-mount or the "Fit to my plan" button) and not yet touched since.
  const [fitDropped, setFitDropped] = useState<string[] | null>(
    initial.autoFitted ? initial.dropped : null,
  );

  const extraUrls = useMemo(() => parseManualUrls(extraUrlsText), [extraUrlsText]);

  const total = useMemo(
    () => computeSelectionTotal(sections, selected, sizes, extraUrls.length),
    [sections, selected, sizes, extraUrls],
  );

  const overCap = exceedsPlanCap(total, planCap);

  // Manually-added URLs share the same plan cap, so the section budget is
  // whatever the cap has left after them. When they alone consume the
  // entire cap this drops to 0 or below, and "Fit to my plan" has nothing
  // left to allocate - see the zero-budget banner below.
  const sectionCap = Math.max(0, planCap - extraUrls.length);
  const sectionBudgetExhausted = sectionCap <= 0;

  function toggle(signature: string) {
    setFitDropped(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(signature)) next.delete(signature);
      else next.add(signature);
      return next;
    });
  }

  function setSize(section: SectionSnapshot, raw: string) {
    setFitDropped(null);
    const clamped = clampSampleSize(raw, section.totalPages);
    setSizes((prev) => ({ ...prev, [section.signature]: clamped }));
  }

  function handleFitToPlan() {
    if (sectionBudgetExhausted) return;
    const fit = fitToPlan(sections, selected, sizes, sectionCap);
    setSizes(fit.sizes);
    setSelected((prev) => removeDroppedSignatures(prev, fit.dropped));
    setFitDropped(fit.dropped);
  }

  function handleSubmit() {
    if (overCap) return;
    const selections = buildSectionSelectionPayload(sections, selected, sizes);
    if (selections.length === 0 && extraUrls.length === 0) return;
    onSubmit(selections, extraUrls);
  }

  const coverageMessage =
    fitDropped !== null ? describeFitCoverage(sections, selected, sizes) : null;
  const dropMessage = fitDropped !== null ? describeFitDrops(sections, fitDropped) : null;
  const samplingExplanation = useMemo(
    () => buildSamplingExplanation(sections, selected, sizes),
    [sections, selected, sizes],
  );
  const hasUtility = sections.some((s) => s.pageType === 'utility');
  const foundPages = sections.reduce((sum, s) => sum + s.totalPages, 0);
  const coveredPages = computeCoveredPages(sections, selected, sizes);

  return (
    <div className="space-y-5">
      <div>
        {/* The one explanation of sampling, above the table so it is read
            before the numbers. Users who meet "4" next to "11" without it
            read the 4 as a limit to remove. */}
        <p className="text-sm text-gray-600 mb-4 max-w-3xl" data-testid="sampling-explanation">
          {samplingExplanation}
          {hasUtility && ' Utility sections are off by default.'}
        </p>

        <div className="rounded-xl border border-gray-200 bg-white shadow-sm divide-y divide-gray-100 overflow-hidden">
          <div className="flex items-center gap-3 px-3.5 py-2 bg-gray-50 border-b border-gray-200">
            <span aria-hidden className="h-1.5 w-1.5 shrink-0" />
            <span aria-hidden className="h-4 w-4 shrink-0" />
            <div className="flex-1 min-w-0 text-[10px] font-semibold uppercase text-gray-400">
              Section
            </div>
            <div className="text-[10px] font-semibold uppercase leading-tight text-gray-400 w-32 shrink-0">
              Pages to scan
            </div>
          </div>
          {sections.map((s) => {
            const isOn = selected.has(s.signature);
            const size = sizes[s.signature] ?? 0;
            const showHint = isOn && isAboveSuggestedSample(s, size);
            const hintId = `sample-hint-${s.signature}`;
            return (
              <div
                key={s.signature}
                className={`group px-3.5 py-3 transition-colors duration-150 ${
                  isOn ? 'bg-white' : 'bg-gray-50/70'
                } hover:bg-blue-50/50 focus-within:bg-blue-50/60`}
              >
                <div className="flex items-center gap-3">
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
                      className={`text-sm font-semibold break-words sm:truncate transition-colors ${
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
                  {/* "4 of 11" reads as a part of the section; two separate
                      columns read as a cap to raise. */}
                  <div className="w-32 shrink-0 flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={s.totalPages}
                      value={size}
                      disabled={!isOn}
                      onChange={(e) => setSize(s, e.target.value)}
                      className="w-16 shrink-0 rounded-md border border-gray-300 px-2 py-1 text-sm tabular-nums transition-colors disabled:bg-gray-100 disabled:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      aria-label={`Pages to scan in ${s.label}, of ${s.totalPages.toLocaleString()}`}
                      aria-describedby={showHint ? hintId : undefined}
                    />
                    <span
                      className={`text-sm tabular-nums whitespace-nowrap ${
                        isOn ? 'text-gray-600' : 'text-gray-400'
                      }`}
                    >
                      of {s.totalPages.toLocaleString()}
                    </span>
                  </div>
                </div>
                {showHint && (
                  <p
                    id={hintId}
                    className="mt-1.5 ml-[2.875rem] text-xs text-amber-700"
                    data-testid="sample-size-hint"
                  >
                    Extra pages from this section usually repeat the same findings. A smaller sample
                    also finishes faster.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <div className="text-sm font-semibold text-gray-900 mb-1">Add more URLs manually</div>
        <textarea
          value={extraUrlsText}
          onChange={(e) => {
            setFitDropped(null);
            setExtraUrlsText(e.target.value);
          }}
          placeholder={'https://example.com/pricing'}
          rows={3}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
        />
        {extraUrls.length > 0 && (
          <div className="text-xs text-gray-500 mt-1">{extraUrls.length} queued</div>
        )}
      </div>

      {coverageMessage && !overCap && (
        <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
          <div className="space-y-1">
            <div>{coverageMessage}</div>
            {dropMessage && <div className="text-emerald-700/90">{dropMessage}</div>}
          </div>
        </div>
      )}

      {overCap && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <div className="flex-1 space-y-2">
            <div>
              {total.toLocaleString()} pages exceeds your plan limit of {planCap.toLocaleString()}.
              {sectionBudgetExhausted
                ? ''
                : ' Reduce a sample size, deselect a section, or fit everything to your plan automatically.'}
            </div>
            {sectionBudgetExhausted ? (
              <div>{describeZeroSectionBudget(extraUrls.length, planCap)}</div>
            ) : (
              <button
                type="button"
                onClick={handleFitToPlan}
                className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-1"
              >
                Fit to my plan
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-between items-center gap-3">
        <div data-testid="selection-summary">
          <div className="text-sm font-medium text-gray-900">
            Scans {total.toLocaleString()} page{total === 1 ? '' : 's'}
          </div>
          {coveredPages > 0 && (
            <div className="text-xs text-gray-500">
              Results cover {coveredPages.toLocaleString()} of the {foundPages.toLocaleString()}{' '}
              pages we found
            </div>
          )}
        </div>
        <button
          type="button"
          className="inline-flex items-center justify-center px-5 py-2 rounded-lg bg-blue-600 text-white font-medium transition-colors hover:bg-blue-700 active:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-50 disabled:hover:bg-blue-600"
          disabled={submitting || total === 0 || overCap}
          onClick={handleSubmit}
        >
          {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
          {submitting ? 'Starting analysis...' : 'Start analysis'}
        </button>
      </div>
    </div>
  );
}
