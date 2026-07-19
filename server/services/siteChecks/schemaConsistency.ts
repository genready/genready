import type { SchemaConsistencyResult, SchemaGap } from '@shared/siteChecks';

const MIN_PAGES_PER_TYPE = 3;
const URL_CAP = 20;

export interface SchemaConsistencyPageInput {
  url: string;
  pageType: string;
  schemaTypesFound: string[];
}

export function computeSchemaConsistency(
  pages: SchemaConsistencyPageInput[],
): SchemaConsistencyResult {
  const byType = new Map<string, SchemaConsistencyPageInput[]>();
  for (const page of pages) {
    const arr = byType.get(page.pageType) ?? [];
    arr.push(page);
    byType.set(page.pageType, arr);
  }

  const gaps: SchemaGap[] = [];
  for (const [pageType, group] of Array.from(byType.entries())) {
    if (group.length < MIN_PAGES_PER_TYPE) continue;

    const schemaCounts = new Map<string, number>();
    for (const page of group) {
      for (const schemaType of Array.from(new Set(page.schemaTypesFound))) {
        schemaCounts.set(schemaType, (schemaCounts.get(schemaType) ?? 0) + 1);
      }
    }

    for (const [schemaType, withCount] of Array.from(schemaCounts.entries())) {
      if (withCount * 2 <= group.length) continue; // not a >50% majority
      if (withCount === group.length) continue; // no gap
      const missing = group.filter((p) => !p.schemaTypesFound.includes(schemaType));
      gaps.push({
        pageType,
        expectedType: schemaType,
        withCount,
        missingCount: missing.length,
        missingUrls: missing.slice(0, URL_CAP).map((p) => p.url),
      });
    }
  }

  gaps.sort((a, b) => b.missingCount - a.missingCount);
  return { status: gaps.length > 0 ? 'warn' : 'pass', gaps };
}
