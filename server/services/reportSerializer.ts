import { getLockedSections, type ReportSectionId } from '@shared/reportSections';
import type { FeatureKey } from '@shared/plans';

/**
 * Fields stripped when the given section is locked. This is the ONLY place
 * that knows which DB columns back which report sections.
 */
const SECTION_FIELDS: Partial<Record<ReportSectionId, string[]>> = {
  recommendations: ['llmData'],
  contentDetail: [
    'deterministicData',
    'aiPromptResults',
    'extractedText',
    'markdownContent',
    'readabilityMarkdown',
    'readabilityStaticMarkdown',
    'visibleTextLines',
    'cleanedHtml',
  ],
  // fixChecklist and pdfExport have no dedicated columns: fixChecklist is
  // derived from the blobs above; pdfExport is enforced at its route.
};

/**
 * Owner identifiers that must never reach a viewer. Reports are readable by
 * UUID without authentication, and `sessionId` is the credential anonymous
 * history is keyed on - anyone holding it can call /api/my-reports with
 * X-Session-Id and read the owner's entire scan list.
 */
const OWNER_FIELDS = ['userId', 'sessionId'] as const;

export interface SerializedReportMeta {
  locked: ReportSectionId[];
  /**
   * True when the report's owner is on a paid plan. A single boolean on
   * purpose: the owner id, email and plan name must never reach a viewer.
   */
  ownerPaid: boolean;
}

export interface SerializeReportOptions {
  ownerPaid?: boolean;
}

export function serializeReportForViewer(
  report: Record<string, any>,
  entitlements: ReadonlySet<FeatureKey>,
  opts: SerializeReportOptions = {},
): Record<string, any> & { meta: SerializedReportMeta } {
  const locked = getLockedSections(entitlements);
  const out: Record<string, any> = { ...report };

  for (const field of OWNER_FIELDS) {
    delete out[field];
  }

  for (const section of locked) {
    for (const field of SECTION_FIELDS[section] ?? []) {
      if (field in out) out[field] = null;
    }
  }

  return {
    ...out,
    meta: { locked, ownerPaid: opts.ownerPaid === true },
  };
}
