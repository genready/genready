/**
 * "How AI sees your homepage": what a person sees (the screenshot) next to
 * what an AI crawler reads (the markdown), plus how much of the page needs
 * JavaScript. Free on every plan; the WordPress plugin shows it.
 */
export const AI_VIEW_MARKDOWN_LIMIT = 200_000;

/** Cut at the limit without splitting a surrogate pair (a lone one breaks PHP json_decode). */
function cutMarkdown(md: string): string {
  if (md.length <= AI_VIEW_MARKDOWN_LIMIT) return md;
  const last = md.charCodeAt(AI_VIEW_MARKDOWN_LIMIT - 1);
  const end =
    last >= 0xd800 && last <= 0xdbff ? AI_VIEW_MARKDOWN_LIMIT - 1 : AI_VIEW_MARKDOWN_LIMIT;
  return md.slice(0, end);
}

export interface AiView {
  markdown: string | null;
  markdownTruncated: boolean;
  screenshotUrl: string | null;
  jsGap: {
    gapPercent: number | null;
    isJavascriptRendered: boolean;
    detectedFramework: string | null;
  } | null;
}

export function buildAiView(
  report: {
    markdownContent?: string | null;
    screenshotUrl?: string | null;
    deterministicData?: unknown;
  },
  origin: string,
): AiView {
  const md = report.markdownContent ?? null;
  const det = (report.deterministicData ?? {}) as Record<string, any>;
  const gap = det.jsVisibilityGap as { missingPercent?: number | null } | undefined;
  let screenshotUrl: string | null = null;
  if (report.screenshotUrl) {
    try {
      screenshotUrl = new URL(report.screenshotUrl, origin).toString();
    } catch {
      screenshotUrl = null;
    }
  }
  return {
    markdown: md === null ? null : cutMarkdown(md),
    markdownTruncated: md !== null && md.length > AI_VIEW_MARKDOWN_LIMIT,
    screenshotUrl,
    jsGap: gap
      ? {
          gapPercent: typeof gap.missingPercent === 'number' ? gap.missingPercent : null,
          isJavascriptRendered: !!det.isJavascriptRendered,
          detectedFramework:
            typeof det.detectedFramework === 'string' ? det.detectedFramework : null,
        }
      : null,
  };
}
