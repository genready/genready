import { useState } from 'react';
import { ContentViewTabs, type VisibleTextLine } from '@/components/content-view-tabs';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { AnalysisReport } from '@shared/schemas/reports';
import { checksOf } from './report-data';
import { NoData } from './report-tabs';

/** The text without the marks of Markdown, for the clipboard. */
function plainText(markdown: string): string {
  return markdown
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/\[(.+?)\]\(.+?\)/g, '$1')
    .replace(/^>\s+/gm, '')
    .replace(/^[*-]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/`(.+?)`/g, '$1')
    .replace(/```[\s\S]*?```/g, '')
    .trim();
}

function CopyButton({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainText(markdown));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // The browser did not allow it. The text on the page can still be selected.
    }
  };
  return (
    <Button variant="outline" onClick={() => void copy()} className="print:hidden">
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

function PageText({ report, markdown }: { report: AnalysisReport; markdown: string }) {
  const checks = checksOf(report);
  const gap = checks.jsVisibilityGap;
  return (
    <ContentViewTabs
      readabilityMarkdown={markdown}
      readabilityStaticMarkdown={report.readabilityStaticMarkdown}
      visibleTextLines={report.visibleTextLines as VisibleTextLine[] | null}
      contentReplaced={gap?.contentReplaced}
      cleanedHtml={report.cleanedHtml}
      serverWordCount={checks.helpful_content_signals?.word_count}
      staticWordCount={gap?.staticWordCount}
      hasJsGap={(gap?.missingPercent ?? 0) >= 10}
      rawStaticWordCount={checks.rawStaticWordCount}
      rawRenderedWordCount={checks.rawRenderedWordCount}
      extractedWordCount={checks.extractedWordCount}
      // Reports made before the JS gap existed have no key: no note.
      jsGap={gap}
    />
  );
}

/** The text of the page as an AI crawler gets it. */
export function AiViewTab({ report }: { report: AnalysisReport }) {
  const markdown = report.readabilityMarkdown;
  if (!markdown) return <NoData>This report has no text of the page.</NoData>;
  return (
    <Card className="overflow-hidden border-0 shadow-lg shadow-slate-200/50">
      <CardContent className="p-6 md:p-10">
        <div className="mb-2 flex items-center justify-between gap-4">
          <h3 className="text-lg font-semibold text-slate-900 sm:text-xl">How AI sees your site</h3>
          <CopyButton markdown={markdown} />
        </div>
        <p className="mb-6 text-sm text-slate-600">
          This is how AI crawlers likely filter and index your page. By stripping away visual
          styling and complex layouts, we can see exactly what content is visible to large language
          models.
        </p>
        <PageText report={report} markdown={markdown} />
      </CardContent>
    </Card>
  );
}
