// Pure helpers behind the section curation table. Exposed as a module so
// they can be unit-tested without React, mirroring url-filter-utils.ts.

import { selfHost } from '@/lib/self-host';
import { PAGE_TYPE_WEIGHTS, type SectionSnapshot } from '@shared/sections';
import { allocateBudget, type BudgetRequest } from '@shared/sectionBudget';

/**
 * Clamp a user-entered sample size to `[0, section.totalPages]`.
 *
 * `raw` accepts either the string straight out of an `<input>` change event
 * or an already-parsed number. Non-numeric input (including `NaN` produced
 * by an empty or partial string) clamps to 0; negative input clamps to 0;
 * anything above the section's total clamps to the total.
 */
export function clampSampleSize(raw: string | number, totalPages: number): number {
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(parsed, totalPages));
}

/**
 * Utility-type sections start deselected - the current `skipUtility`
 * default carried over from the legacy page-type curation table.
 */
export function defaultSelectedSignatures(sections: SectionSnapshot[]): Set<string> {
  return new Set(sections.filter((s) => s.pageType !== 'utility').map((s) => s.signature));
}

/** Each section's initial sample size, keyed by signature. */
export function defaultSampleSizes(sections: SectionSnapshot[]): Record<string, number> {
  return Object.fromEntries(sections.map((s) => [s.signature, s.sampleSize]));
}

/**
 * The running total of pages that would be analyzed: the sample sizes of
 * every selected section plus one page per manually-added URL.
 */
export function computeSelectionTotal(
  sections: SectionSnapshot[],
  selected: ReadonlySet<string>,
  sizes: Record<string, number>,
  extraUrlCount: number,
): number {
  const sectionTotal = sections
    .filter((s) => selected.has(s.signature))
    .reduce((sum, s) => sum + (sizes[s.signature] ?? 0), 0);
  return sectionTotal + extraUrlCount;
}

/** Whether the running total exceeds the plan's page cap. Equal to the cap is fine. */
export function exceedsPlanCap(total: number, planCap: number): boolean {
  return total > planCap;
}

export interface SectionSelectionPayloadEntry {
  signature: string;
  sampleSize: number;
}

/**
 * Build the `{ signature, sampleSize }[]` submission payload from the
 * selection state - deselected sections and zero-size entries are dropped
 * rather than sent as no-ops.
 */
export function buildSectionSelectionPayload(
  sections: SectionSnapshot[],
  selected: ReadonlySet<string>,
  sizes: Record<string, number>,
): SectionSelectionPayloadEntry[] {
  return sections
    .filter((s) => selected.has(s.signature) && (sizes[s.signature] ?? 0) > 0)
    .map((s) => ({ signature: s.signature, sampleSize: sizes[s.signature] ?? 0 }));
}

/**
 * Parse the manual-URL textarea into a trimmed, de-duplicated list. URLs may
 * be separated by newlines, commas, or semicolons.
 */
export function parseManualUrls(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\r\n,;]+/)) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export interface FitToPlanResult {
  /**
   * Sample size per signature after fitting the selection to `planCap`.
   * Covers every section passed in - a section that was not selected, or
   * was selected but untouched by the allocation, keeps its existing size;
   * a section dropped for exceeding the cap is zeroed out.
   */
  sizes: Record<string, number>;
  /**
   * Signatures dropped because there were more selected sections than
   * `planCap` allows, or because `planCap` itself was zero or negative -
   * reported so the UI can name them rather than let them silently vanish.
   */
  dropped: string[];
  /**
   * True when there was at least one selected section to fit but `planCap`
   * was zero or negative, so nothing could be funded - every selected
   * section landed in `dropped` with a size of 0. Lets the caller tell
   * "nothing affordable" apart from a normal fit (which may still drop some
   * sections while funding others) and from "nothing selected" (which
   * leaves `dropped` empty and this false).
   */
  budgetExhausted: boolean;
}

/**
 * Compute the sample sizes the server's `allocateBudget` would assign for
 * the current selection under `planCap`. Shares the exact allocator the
 * server runs, so this is what the server would do, not a client-side guess
 * at it - the same floor-of-1-per-section, proportional-remainder, and
 * rank-and-drop behavior described in sectionSampler.ts.
 */
export function fitToPlan(
  sections: SectionSnapshot[],
  selected: ReadonlySet<string>,
  sizes: Record<string, number>,
  planCap: number,
): FitToPlanResult {
  const selectedSections = sections.filter((s) => selected.has(s.signature));
  const requests: BudgetRequest[] = selectedSections.map((s) => ({
    signature: s.signature,
    totalPages: s.totalPages,
    requested: sizes[s.signature] ?? 0,
    typeWeight: PAGE_TYPE_WEIGHTS[s.pageType] ?? 1.0,
  }));

  const { allocated, dropped } = allocateBudget(requests, planCap);
  const droppedSet = new Set(dropped);

  const nextSizes: Record<string, number> = { ...sizes };
  for (const s of selectedSections) {
    if (allocated.has(s.signature)) {
      nextSizes[s.signature] = allocated.get(s.signature)!;
    } else if (droppedSet.has(s.signature)) {
      nextSizes[s.signature] = 0;
    }
  }

  const budgetExhausted = planCap <= 0 && selectedSections.length > 0;

  return { sizes: nextSizes, dropped, budgetExhausted };
}

/** Selection with every `dropped` signature removed. Used after a fit to
 *  deselect the sections that could not fit the plan, rather than leaving
 *  them checked with a zeroed-out size. */
export function removeDroppedSignatures(
  selected: ReadonlySet<string>,
  dropped: readonly string[],
): Set<string> {
  if (dropped.length === 0) return new Set(selected);
  const next = new Set(selected);
  for (const sig of dropped) next.delete(sig);
  return next;
}

export interface InitialCurationState {
  selected: Set<string>;
  sizes: Record<string, number>;
  /** True when the auto-suggested defaults already exceeded `planCap` and
   *  had to be fitted before the user touched anything. */
  autoFitted: boolean;
  dropped: string[];
}

/**
 * The section table's starting selection and sample sizes. If the
 * auto-suggested defaults already exceed `planCap`, applies `fitToPlan` so a
 * free user opens curation on a workable plan instead of a red over-cap
 * banner and ten inputs to hand-edit. A no-op whenever there is headroom.
 */
export function initialCurationState(
  sections: SectionSnapshot[],
  planCap: number,
): InitialCurationState {
  const selected = defaultSelectedSignatures(sections);
  const sizes = defaultSampleSizes(sections);
  const total = computeSelectionTotal(sections, selected, sizes, 0);
  if (!exceedsPlanCap(total, planCap)) {
    return { selected, sizes, autoFitted: false, dropped: [] };
  }
  const fit = fitToPlan(sections, selected, sizes, planCap);
  return {
    selected: removeDroppedSignatures(selected, fit.dropped),
    sizes: fit.sizes,
    autoFitted: true,
    dropped: fit.dropped,
  };
}

/**
 * Human-readable summary of what a fitted plan covers - how many sections
 * and at what depth, in the spirit of the spec's "all 8 sections covered at
 * 1 page each" example. Factual, not salesy.
 */
export function describeFitCoverage(
  sections: SectionSnapshot[],
  selected: ReadonlySet<string>,
  sizes: Record<string, number>,
): string {
  const covered = sections.filter((s) => selected.has(s.signature));
  if (covered.length === 0) return 'No sections selected.';
  const depths = covered.map((s) => sizes[s.signature] ?? 0);
  const min = Math.min(...depths);
  const max = Math.max(...depths);
  const total = depths.reduce((a, b) => a + b, 0);
  const depthText =
    min === max ? `${min} page${min === 1 ? '' : 's'} each` : `${min}-${max} pages each`;
  return `All ${covered.length} section${covered.length === 1 ? '' : 's'} covered, ${depthText} (${total} page${
    total === 1 ? '' : 's'
  } total).`;
}

/**
 * Names the sections a fit had to drop because there were more selected
 * sections than the plan cap allows, and why - a silently truncated list is
 * the failure mode the spec calls out, so drops are always named.
 */
export function describeFitDrops(
  sections: SectionSnapshot[],
  dropped: readonly string[],
): string | null {
  if (dropped.length === 0) return null;
  const labels = dropped.map((sig) => sections.find((s) => s.signature === sig)?.label ?? sig);
  const verb = labels.length === 1 ? 'was' : 'were';
  const owner = selfHost() ? 'one site scan' : 'your plan';
  return `${labels.length} section${
    labels.length === 1 ? '' : 's'
  } ${verb} dropped because ${owner} doesn't have room for all of them: ${labels.join(', ')}.`;
}

/** The warning above the button of fitLabel(). `canFit`: there is room to fit the sections. */
export function describeOverCap(total: number, cap: number, canFit: boolean): string {
  const count = `${total.toLocaleString()} pages`;
  if (selfHost()) {
    const text = `${count} are more than the ${cap.toLocaleString()} that one site scan can read.`;
    return canFit ? `${text} Reduce a sample size, deselect a section, or fit them.` : text;
  }
  const text = `${count} exceeds your plan limit of ${cap.toLocaleString()}.`;
  return canFit
    ? `${text} Reduce a sample size, deselect a section, or fit everything to your plan automatically.`
    : text;
}

export function fitLabel(): string {
  return selfHost() ? 'Fit to the limit' : 'Fit to my plan';
}

/**
 * Explains why "Fit to my plan" cannot do anything: the manually-added URLs
 * alone already use up the whole plan cap, so there is no section budget
 * left to fit into. Names the actual numbers and the two real ways out -
 * remove some manual URLs, or upgrade for a larger cap - rather than
 * rendering a button that would silently no-op.
 */
export function describeZeroSectionBudget(extraUrlCount: number, planCap: number): string {
  const isPlural = extraUrlCount !== 1;
  const urlWord = isPlural ? 'URLs' : 'URL';
  const exceedVerb = isPlural ? 'exceed' : 'exceeds';
  const useUpVerb = isPlural ? 'use up' : 'uses up';
  const verb = extraUrlCount > planCap ? `already ${exceedVerb}` : `already ${useUpVerb} all of`;
  if (selfHost()) {
    return `Your ${extraUrlCount} manually-added ${urlWord} ${verb} the ${planCap.toLocaleString()} pages of one site scan, leaving no room for sections. Remove some manually-added URLs.`;
  }
  return `Your ${extraUrlCount} manually-added ${urlWord} ${verb} your plan's ${planCap.toLocaleString()}-page limit, leaving no room for sections. Remove some manually-added URLs, or upgrade your plan for a larger page limit.`;
}

/**
 * Human-readable text for a section's skeleton row. `__other__` is an
 * internal sentinel the clusterer uses for the catch-all bucket it folds
 * small/overflow sections into (see sectionClusterer.ts's clampSections) -
 * it was never meant to reach the screen. Every other skeleton is already
 * a readable path pattern (e.g. `/blog/{slug}`) and passes through as-is.
 *
 * The bucket is not only "small" sections: clampSections also folds in
 * whichever sections are smallest once there are more than MAX_SECTIONS
 * distinct groups, purely to keep the table from growing without bound.
 * Either way the sections landing here are the smallest ones the clusterer
 * found, so "smaller groups" describes both paths truthfully without
 * claiming a specific page-count threshold that only holds for one of them.
 */
export function displaySkeleton(skeleton: string): string {
  return skeleton === '__other__' ? 'Smaller groups combined to keep this list short' : skeleton;
}

/**
 * The explanation shown above the section table: why a few pages per section
 * are enough. Quotes the currently-selected section with the most pages that
 * still has headroom between its sample size and its total, so the example
 * is a real "a few pages stand in for many", not a fully-covered section
 * where that would not be true. Drops the example when no section qualifies
 * (nothing selected yet, or every selected section is fully sampled).
 */
export function buildSamplingExplanation(
  sections: SectionSnapshot[],
  selected: ReadonlySet<string>,
  sizes: Record<string, number>,
): string {
  const base =
    'Pages in one section share a template, so they usually have the same issues. ' +
    'We scan a few pages from each section and apply the results to the whole section.';

  const candidates = sections
    .filter((s) => selected.has(s.signature))
    .filter((s) => s.totalPages > (sizes[s.signature] ?? 0) && (sizes[s.signature] ?? 0) > 0)
    .sort((a, b) => b.totalPages - a.totalPages);

  const example = candidates[0];
  if (!example) return base;

  const sample = sizes[example.signature] ?? 0;
  const total = example.totalPages.toLocaleString();
  return (
    `${base} For example, ${sample.toLocaleString()} of your ${total} ` +
    `${example.label.toLowerCase()} stand for all ${total}.`
  );
}

/**
 * How many discovered pages the results speak for: every page of each
 * selected section that has a sample, since the sample's findings are
 * extrapolated to the whole section (see runRegime.ts).
 */
export function computeCoveredPages(
  sections: SectionSnapshot[],
  selected: ReadonlySet<string>,
  sizes: Record<string, number>,
): number {
  return sections
    .filter((s) => selected.has(s.signature) && (sizes[s.signature] ?? 0) > 0)
    .reduce((sum, s) => sum + s.totalPages, 0);
}

/**
 * Whether the user raised a section's sample past the suggested size, which
 * is when the "extra pages repeat the same findings" hint is worth showing.
 */
export function isAboveSuggestedSample(section: SectionSnapshot, size: number): boolean {
  return size > section.sampleSize;
}
