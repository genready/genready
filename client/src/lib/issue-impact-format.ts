// Pure formatting helpers behind the issue card's impact display. Exposed
// as a module so they can be unit-tested without React, mirroring
// url-filter-utils.ts and section-curation-utils.ts.
//
// The point of this module: an extrapolated count must never look like a
// fact. `affectedPageCount` on an AggregatedIssue can be extrapolated from a
// handful of sampled pages in a section, so anything short of an exact,
// fully-scanned count needs both a visual hedge (the tilde) and the
// evidence backing it (what was actually sampled, and how confident the
// estimate is).
//
// Every formatter below takes the whole `AggregatedIssue` rather than a
// bare primitive extracted by the caller. An issue carries three plausible
// "which number" candidates - affectedPageCount (extrapolated),
// scannedPageCount (uncapped, actually scanned), and examplePages.length
// (capped at 25) - and handing a formatter the wrong one is silent and easy
// to get wrong at the call site (this happened once already, with the
// re-scan label). Reading the field inside the tested function instead of
// at the call site makes the wrong number unrepresentable: there is no
// longer a source to swap.

import type { AggregatedIssue } from './api-domains';

/**
 * Format the headline affected-page count. An exact count states a fact
 * ("3 pages affected"); anything extrapolated from a sample carries a
 * leading tilde so it never reads with more certainty than it has
 * ("~1,240 pages affected"). Reads affectedPageCount and confidence.
 */
export function formatAffectedCount(issue: AggregatedIssue): string {
  const { affectedPageCount, confidence } = issue;
  const noun = affectedPageCount === 1 ? 'page' : 'pages';
  const count = affectedPageCount.toLocaleString();
  return confidence === 'exact' ? `${count} ${noun} affected` : `~${count} ${noun} affected`;
}

/**
 * Whether an evidence line should render at all. No sections sampled, no
 * line - there is nothing to show evidence for. Reads bySection.
 */
export function hasEvidenceLine(issue: AggregatedIssue): boolean {
  return issue.bySection.length > 0;
}

/**
 * Build the line backing an extrapolated count: the sampled-vs-flagged
 * ratio for every section the metric spans, plus the confidence tier when
 * the count is not exact. A metric spanning several sections joins each
 * section's ratio rather than summing them, so the reader can see which
 * section carried how much evidence. Reads bySection and confidence.
 *
 * Returns '' when there is nothing to show; pair with hasEvidenceLine
 * before rendering.
 */
export function formatEvidenceLine(issue: AggregatedIssue): string {
  const { bySection, confidence } = issue;
  if (bySection.length === 0) return '';
  // The clusterer suffixes colliding labels ("Blog posts (2)") site-wide. Once
  // most sections are named by path that suffix usually guards nothing here,
  // so it is dropped unless two names on this line would otherwise match.
  const names = bySection.map((s) => urlPattern(s.signature) ?? baseLabel(s.label));
  const perSection = bySection
    .map((s, i) => {
      const shared = names.filter((n) => n === names[i]).length > 1;
      const pattern = urlPattern(s.signature);
      const name = !shared ? names[i] : pattern ? `${pattern} (${baseLabel(s.label)})` : s.label;
      return `${name}: ${s.prevalence.flagged} of ${s.prevalence.sampled} sampled`;
    })
    .join('; ');
  return confidence === 'exact' ? perSection : `${perSection} (${confidence} confidence)`;
}

/**
 * The section's URL pattern ("/c/*") from its `pageType:skeleton` signature.
 *
 * Section labels are derived from a page-type guess, so one site can show
 * "Blog posts - C", "Blog posts" and "Blog posts - Blog" side by side; the
 * path is what actually tells them apart. Returns null when the skeleton has
 * no fixed segment to show ("/", "/{slug}", the "__other__" catch-all), where
 * the label ("Homepage", "Top-level pages") says more than the pattern would.
 */
function urlPattern(signature: string): string | null {
  const skeleton = signature.slice(signature.indexOf(':') + 1);
  if (!skeleton.startsWith('/')) return null;
  const segments = skeleton.split('/').filter(Boolean);
  if (!segments.some((seg) => !seg.startsWith('{'))) return null;
  return '/' + segments.map((seg) => (seg.startsWith('{') ? '*' : seg)).join('/');
}

function baseLabel(label: string): string {
  return label.replace(/ \(\d+\)$/, '');
}

/**
 * Label for the re-scan control. Reads examplePages.length - the control
 * must be keyed to the number of URLs it actually re-scans, not a bigger,
 * more impressive-looking number. The button posts issue.examplePages
 * (capped at 25) to onRescan, so the label has to match that, never
 * scannedPageCount (uncapped) or affectedPageCount (the extrapolated
 * total). Passing a count larger than what actually gets re-scanned would
 * repeat, in the re-scan control, the exact kind of overclaiming this
 * whole feature exists to prevent.
 */
export function formatRescanLabel(issue: AggregatedIssue): string {
  const rescanCount = issue.examplePages.length;
  const noun = rescanCount === 1 ? 'page' : 'pages';
  return `Re-scan ${rescanCount} ${noun}`;
}

/**
 * Heading for the example-pages list. Reads examplePages.length.
 * Deliberately does not claim completeness - an issue can report 1,240
 * affected pages while listing 25 URLs, so the heading says how many
 * examples are shown, never "all" or "every".
 */
export function formatExamplesHeading(issue: AggregatedIssue): string {
  const exampleCount = issue.examplePages.length;
  return exampleCount === 1 ? 'Example page' : `Example pages (${exampleCount} shown)`;
}
