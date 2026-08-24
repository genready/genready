// Pure helpers behind the section curation table. Exposed as a module so
// they can be unit-tested without React, mirroring url-filter-utils.ts.

import type { SectionSnapshot } from '@shared/sections';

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

/**
 * Human-readable text for a section's skeleton row. `__other__` is an
 * internal sentinel the clusterer uses for the catch-all bucket it folds
 * small/overflow sections into (see sectionClusterer.ts's clampSections) -
 * it was never meant to reach the screen. Every other skeleton is already
 * a readable path pattern (e.g. `/blog/{slug}`) and passes through as-is.
 */
export function displaySkeleton(skeleton: string): string {
  return skeleton === '__other__' ? 'Various pages' : skeleton;
}
