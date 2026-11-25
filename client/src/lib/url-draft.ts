/**
 * The report page's "Analyze" input keeps what the user typed. The page stays
 * mounted when the user opens another report from the sidebar, so a plain
 * string draft would keep showing the old URL. Tying the draft to the report
 * it was typed on drops it as soon as the report changes, and the input falls
 * back to the new report's URL.
 */
export interface UrlDraft {
  reportId: string | undefined;
  value: string;
}

export function draftForReport(
  draft: UrlDraft | null,
  reportId: string | undefined,
): string | null {
  return draft && draft.reportId === reportId ? draft.value : null;
}
