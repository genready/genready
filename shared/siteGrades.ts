/**
 * Derived (never stored) grade, verdict, and section-grade helpers.
 * Pure functions over stored aggregate scores and page rows.
 */

export interface VerdictInput {
  content: number;
  crawlability: number;
  /** null for legacy runs without site checks. */
  agentDetectedCount: number | null;
}

function levelWord(score: number): string {
  if (score >= 75) return 'Strong';
  if (score >= 55) return 'Decent';
  return 'Weak';
}

export function verdictLine(input: VerdictInput): string {
  const content = `${levelWord(input.content)} content`;
  const access = `${levelWord(input.crawlability).toLowerCase()} agent access`;
  if (input.agentDetectedCount === null) return `${content}, ${access}`;
  const agents =
    input.agentDetectedCount === 0
      ? 'no agent standards'
      : input.agentDetectedCount <= 2
        ? 'early agent standards'
        : 'agent-ready standards';
  return `${content}, ${access}, ${agents}`;
}

export interface SectionPageInput {
  url: string;
  overall: number | null;
  /** Grouping fallback when no path section meets the threshold (spec). */
  pageType?: string;
}

export interface SectionGrade {
  section: string;
  pageCount: number;
  avgOverall: number;
}

function firstSegment(url: string): string {
  try {
    const path = new URL(url).pathname;
    const seg = path.split('/').filter(Boolean)[0];
    return seg ? `/${seg}` : '/';
  } catch {
    return '/';
  }
}

function buildSections(
  entries: Array<{ key: string; score: number }>,
  minPages: number,
): { sections: SectionGrade[]; namedCount: number } {
  const buckets = new Map<string, number[]>();
  for (const e of entries) {
    const arr = buckets.get(e.key) ?? [];
    arr.push(e.score);
    buckets.set(e.key, arr);
  }

  const named: SectionGrade[] = [];
  const other: number[] = [];
  for (const [section, scores] of Array.from(buckets.entries())) {
    if (scores.length >= minPages) {
      const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
      named.push({
        section,
        pageCount: scores.length,
        avgOverall: +avg.toFixed(1),
      });
    } else {
      other.push(...scores);
    }
  }

  named.sort((a, b) => b.pageCount - a.pageCount || a.section.localeCompare(b.section));
  const namedCount = named.length;
  if (other.length > 0) {
    const avg = other.reduce((a, b) => a + b, 0) / other.length;
    named.push({
      section: 'other',
      pageCount: other.length,
      avgOverall: +avg.toFixed(1),
    });
  }
  return { sections: named, namedCount };
}

/** Which key the grouping actually used, so callers can label it honestly. */
export type SectionGroupingMode = 'path' | 'pageType';

/** A stored page-type key (`blog_post`) as words (`Blog post`). */
export function pageTypeLabel(pageType: string): string {
  if (pageType === 'other') return 'Other';
  return pageType.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** A section-grade key for display: page-type keys as words, URL paths as they are. */
export function sectionLabel(section: string, mode: SectionGroupingMode): string {
  if (section === 'other') return 'Other';
  return mode === 'pageType' ? pageTypeLabel(section) : section;
}

export interface GroupedSectionGrades {
  mode: SectionGroupingMode;
  sections: SectionGrade[];
}

/**
 * Same grouping as `sectionGrades`, but it also reports which key won.
 *
 * The heading over these cards used to read "By section" whichever way the
 * grouping fell, which is vague when it grouped by URL path and wrong when it
 * fell back to page type. Callers use `mode` to name what is actually on
 * screen.
 */
export function groupedSectionGrades(
  pages: SectionPageInput[],
  minPages = 3,
): GroupedSectionGrades {
  const scored = pages.filter(
    (p): p is SectionPageInput & { overall: number } => p.overall !== null,
  );
  const byPath = buildSections(
    scored.map((p) => ({ key: firstSegment(p.url), score: p.overall })),
    minPages,
  );
  if (byPath.namedCount > 0) return { mode: 'path', sections: byPath.sections };

  const withType = scored.filter((p) => p.pageType);
  if (withType.length > 0) {
    const byType = buildSections(
      withType.map((p) => ({ key: p.pageType!, score: p.overall })),
      minPages,
    );
    if (byType.namedCount > 0) return { mode: 'pageType', sections: byType.sections };
  }
  return { mode: 'path', sections: byPath.sections };
}

export function sectionGrades(pages: SectionPageInput[], minPages = 3): SectionGrade[] {
  const scored = pages.filter(
    (p): p is SectionPageInput & { overall: number } => p.overall !== null,
  );
  const byPath = buildSections(
    scored.map((p) => ({ key: firstSegment(p.url), score: p.overall })),
    minPages,
  );
  if (byPath.namedCount > 0) return byPath.sections;

  // Spec fallback: when path sections are too sparse, group by page type.
  const withType = scored.filter((p) => p.pageType);
  if (withType.length > 0) {
    const byType = buildSections(
      withType.map((p) => ({ key: p.pageType!, score: p.overall })),
      minPages,
    );
    if (byType.namedCount > 0) return byType.sections;
  }
  return byPath.sections;
}
