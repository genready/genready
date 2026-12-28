import { useState } from 'react';
import DOMPurify from 'dompurify';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Zap, Search } from 'lucide-react';
import { LearnMore } from '@/components/ui/learn-more-button';

/** One line of the rendered page's visible text (server/workers/analysis/visibleTextGap.ts). */
export interface VisibleTextLine {
  text: string;
  words: number;
  /** Missing from the raw HTML: only crawlers that run JavaScript get it. */
  missing: boolean;
}

export interface ContentReplaced {
  /** Words of the raw HTML's main text. */
  rawWords: number;
  /** Of those, the words visitors never see. */
  hiddenWords: number;
}

interface ContentViewTabsProps {
  readabilityMarkdown: string;
  readabilityStaticMarkdown?: string | null;
  /** The visible lines the JS gap was measured on; null for reports made before they were stored. */
  visibleTextLines?: VisibleTextLine[] | null;
  /** Set when the page replaces its content with JavaScript (jsVisibilityGap.contentReplaced). */
  contentReplaced?: ContentReplaced | null;
  cleanedHtml?: string | null;
  serverWordCount?: number;
  staticWordCount?: number;
  hasJsGap?: boolean;
  rawStaticWordCount?: number;
  /** Raw word count of the browser-rendered page; null when it was not rendered. */
  rawRenderedWordCount?: number | null;
  extractedWordCount?: number;
  /**
   * The report's JS gap: null when the page does not depend on JavaScript,
   * missingPercent null when the browser read failed. Leave out for no note.
   */
  jsGap?: { missingPercent: number | null } | null;
}

/** Why the report shows one view and no Fast and Deep tabs. */
function singleViewNote(jsGap: ContentViewTabsProps['jsGap']): string | null {
  if (jsGap === undefined) return null;
  const same = 'Fast Crawlers and Deep Crawlers see the same content.';
  if (jsGap === null) return `${same} This page does not depend on JavaScript.`;
  if (jsGap.missingPercent === null) {
    return 'The JavaScript version of this page could not be read. This view shows only what Fast Crawlers see.';
  }
  return `${same} Only ${jsGap.missingPercent}% of the text visitors see needs JavaScript.`;
}

function formatMarkdownToHtml(markdown: string): string {
  // Normalize list markers: collapse extra whitespace after - * or digit. to single space
  let html = markdown.replace(/^([-*])\s+/gm, '$1 ').replace(/^(\d+\.)\s+/gm, '$1 ');

  // Collapse blank lines between consecutive list items so they group into one list
  html = html
    .replace(/^([-*] .+)\n\n(?=[-*] )/gm, '$1\n')
    .replace(/^(\d+\. .+)\n\n(?=\d+\. )/gm, '$1\n');

  // Not an <h1>: our page has one already, and this is the title of the scanned page.
  html = html
    .replace(
      /^# (.+)$/gm,
      '<div role="heading" aria-level="2" class="mb-5 mt-2 text-2xl font-bold text-slate-900">$1</div>',
    )
    .replace(/^## (.+)$/gm, '<h2 class="text-xl font-semibold mb-3">$1</h2>')
    .replace(/^### (.+)$/gm, '<h3 class="text-lg font-medium mb-2">$1</h3>')
    .replace(/^#### (.+)$/gm, '<h4>$1</h4>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\*)\*([^*]+?)\*(?!\*)/g, '<em>$1</em>')
    .replace(
      /\[(.+?)\]\((.+?)\)/g,
      '<a href="$2" class="text-blue-600 no-underline hover:underline">$1</a>',
    )
    .replace(
      /^> (.+)$/gm,
      '<blockquote class="border-l-4 border-blue-200 pl-4 text-slate-600 italic">$1</blockquote>',
    );

  html = html.replace(/((?:^[-*] .+$\n?)+)/gm, (match) => {
    const items = match
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => `<li class="ml-4">${line.replace(/^[-*] /, '')}</li>`)
      .join('\n');
    return `<ul class="list-disc pl-4 my-1">\n${items}\n</ul>`;
  });

  html = html.replace(/((?:^\d+\. .+$\n?)+)/gm, (match) => {
    const items = match
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => `<li class="ml-4">${line.replace(/^\d+\. /, '')}</li>`)
      .join('\n');
    return `<ol class="list-decimal pl-4 my-1">\n${items}\n</ol>`;
  });

  // Convert paragraph breaks and newlines, but skip newlines inside list/ol tags
  html = html
    .replace(/\n\n/g, "</p><p class='mb-3'>")
    .replace(/(<\/li>)\n/g, '$1')
    .replace(/\n(<li[\s>])/g, '$1')
    .replace(/(<ul[^>]*>)\n/g, '$1')
    .replace(/\n(<\/ul>)/g, '$1')
    .replace(/(<ol[^>]*>)\n/g, '$1')
    .replace(/\n(<\/ol>)/g, '$1')
    .replace(/(<\/ul>)\n/g, '$1')
    .replace(/(<\/ol>)\n/g, '$1')
    .replace(/\n/g, '<br>');

  return html;
}

function countWords(text: string): number {
  return text.split(/\s+/).filter((word) => word.length > 0).length;
}

/**
 * Renders the AI-visible vs Filtered content coverage bar. Both counts must
 * come from the same page (the raw HTML, or the rendered page). The raw count
 * skips one-letter tokens and the extractor does not, so on a near-empty page
 * the extractor can come out a word or two higher; the total is floored at the
 * visible count so the bar never reads "9 of 8" or a negative filtered count.
 */
function CoverageBar({ rawWordCount, aiVisibleWordCount }: CoverageCounts) {
  const totalWordCount = Math.max(rawWordCount, aiVisibleWordCount);
  const pct = Math.round((aiVisibleWordCount / totalWordCount) * 100);
  return (
    <div className="mt-4">
      <div className="relative h-7 bg-slate-300 rounded-full overflow-hidden">
        <div
          className="absolute inset-y-0 left-0 bg-emerald-700 rounded-l-full transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
        <div className="absolute inset-0 flex items-center justify-between">
          <span className="text-xs font-semibold text-white px-3 truncate">
            AI-visible: {aiVisibleWordCount.toLocaleString()} words
          </span>
          <span className="mx-1 rounded-full bg-white/90 px-2 text-xs font-semibold text-slate-800 truncate text-right">
            Filtered: {(totalWordCount - aiVisibleWordCount).toLocaleString()} words
          </span>
        </div>
      </div>
      <div className="flex items-center justify-between mt-1.5">
        <p className="text-xs text-slate-500">
          Total: {totalWordCount.toLocaleString()} words{' '}
          <span className="text-slate-600">(includes headers, navigation, footer, everything)</span>
        </p>
        <LearnMore
          metricKey="Content Visibility"
          variant="inline"
          tone="blue"
          className="text-xs ml-2 shrink-0"
        />
      </div>
    </div>
  );
}

interface CoverageCounts {
  /** Every word in the page's text, header, navigation and footer included */
  rawWordCount: number;
  /** Words the extractor kept from that same page */
  aiVisibleWordCount: number;
}

/** Pairs two counts for the coverage bar, or null when either is missing. */
function coverageCounts(
  rawWordCount: number | null | undefined,
  aiVisibleWordCount: number | null | undefined,
): CoverageCounts | null {
  if (!rawWordCount || !aiVisibleWordCount) return null;
  return { rawWordCount, aiVisibleWordCount };
}

/** Renders a single markdown view as formatted content */
function MarkdownPane({
  markdown,
  cleanedHtml,
  wordCount,
  paneId,
  coverage,
}: {
  markdown: string;
  cleanedHtml?: string | null;
  wordCount?: number;
  paneId: string;
  coverage: CoverageCounts | null;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const textToCopy = markdown
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/\*(.+?)\*/g, '$1')
      .replace(/\[(.+?)\]\(.+?\)/g, '$1')
      .replace(/^>\s+/gm, '')
      .replace(/^[\*\-]\s+/gm, '')
      .replace(/^\d+\.\s+/gm, '')
      .replace(/`(.+?)`/g, '$1')
      .replace(/```[\s\S]*?```/g, '')
      .trim();

    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  const displayWordCount = wordCount ?? countWords(markdown);

  return (
    <div>
      <div
        className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-6 md:p-8"
        tabIndex={0}
        role="region"
        aria-label="Page content as AI sees it"
      >
        <div className="prose prose-base max-w-none prose-headings:text-slate-900 prose-h2:text-xl prose-h2:font-semibold prose-h2:mb-4 prose-h2:mt-6 prose-h3:text-lg prose-h3:font-medium prose-h3:mb-3 prose-h3:mt-5 prose-p:text-slate-800 prose-p:leading-relaxed prose-p:mb-4 prose-ul:text-slate-800 prose-ul:my-3 prose-ul:pl-8 prose-ol:text-slate-800 prose-ol:my-3 prose-ol:pl-8 prose-li:mb-0.5 prose-li:leading-relaxed prose-strong:text-slate-900 prose-em:text-slate-800 prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline prose-blockquote:border-l-4 prose-blockquote:border-blue-300 prose-blockquote:pl-4 prose-blockquote:text-slate-700 prose-blockquote:italic prose-blockquote:my-4">
          <div
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(formatMarkdownToHtml(markdown)),
            }}
          />
        </div>
      </div>

      {coverage && <CoverageBar {...coverage} />}
    </div>
  );
}

const sumWords = (lines: VisibleTextLine[]) => lines.reduce((sum, line) => sum + line.words, 0);

/** The visible text as paragraphs; lines that need JavaScript are marked when `markMissing` is set. */
function LinesPane({
  lines,
  paneId,
  markMissing,
}: {
  lines: VisibleTextLine[];
  paneId: string;
  markMissing: boolean;
}) {
  return (
    <div
      className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-6 md:p-8 space-y-3 text-base leading-relaxed text-slate-800"
      tabIndex={0}
      role="region"
      aria-label="Page content as AI sees it"
      data-testid={`lines-${paneId}`}
    >
      {lines.map((line, i) =>
        markMissing && line.missing ? (
          <p key={i} className="border-l-4 border-slate-400 bg-white pl-3 py-1 rounded-r">
            <span className="mr-2 inline-block rounded bg-slate-200 px-1.5 py-0.5 align-middle text-[11px] font-semibold uppercase tracking-wide text-slate-900">
              Needs JavaScript
            </span>
            {line.text}
          </p>
        ) : (
          <p key={i}>{line.text}</p>
        ),
      )}
    </div>
  );
}

export function ContentViewTabs({
  readabilityMarkdown,
  readabilityStaticMarkdown,
  visibleTextLines,
  contentReplaced,
  cleanedHtml,
  serverWordCount,
  staticWordCount,
  hasJsGap,
  rawStaticWordCount,
  rawRenderedWordCount,
  extractedWordCount,
  jsGap,
}: ContentViewTabsProps) {
  // extractedWordCount comes from the page the report scored: the rendered
  // page when the browser render found more words than the raw HTML, the raw
  // HTML otherwise (analysisWorker). Its total has to come from the same page.
  const scoredRawWordCount =
    rawRenderedWordCount && rawRenderedWordCount > (rawStaticWordCount ?? 0)
      ? rawRenderedWordCount
      : rawStaticWordCount;
  const scoredCoverage = coverageCounts(scoredRawWordCount, extractedWordCount);

  // Determine if we have two distinct views
  const hasStaticMarkdown =
    !!readabilityStaticMarkdown && readabilityStaticMarkdown !== readabilityMarkdown;
  const showDualView = hasJsGap && hasStaticMarkdown;

  // Visible lines stored: both views show what a visitor sees, counted like the JS gap card.
  if (hasJsGap && visibleTextLines && visibleTextLines.length > 0) {
    return (
      <VisibleLinesTabs
        lines={visibleTextLines}
        replaced={
          contentReplaced && readabilityStaticMarkdown
            ? { ...contentReplaced, rawMarkdown: readabilityStaticMarkdown }
            : null
        }
      />
    );
  }

  // Single view - show MarkdownPane
  if (!showDualView) {
    const note = singleViewNote(jsGap);
    return (
      <div>
        {note && <p className="mb-3 text-sm text-slate-600">{note}</p>}
        <MarkdownPane
          markdown={readabilityMarkdown}
          cleanedHtml={cleanedHtml}
          wordCount={serverWordCount}
          paneId="single"
          coverage={scoredCoverage}
        />
      </div>
    );
  }

  // Dual view - Fast Crawler vs Deep Crawler tabs
  const staticWc = staticWordCount ?? countWords(readabilityStaticMarkdown!);
  const renderedWc = serverWordCount ?? countWords(readabilityMarkdown);

  return (
    <Tabs defaultValue="fast" className="w-full">
      <CrawlerTabsList />

      <TabsContent value="fast" className="mt-0">
        <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
          This is what Fast Crawlers see - they fetch raw HTML without executing JavaScript.{' '}
          <strong>{staticWc.toLocaleString()} words</strong> of main content visible.{' '}
          <LearnMore metricKey="Fast vs Deep Crawlers" variant="inline" tone="blue" />
        </div>
        <MarkdownPane
          markdown={readabilityStaticMarkdown!}
          wordCount={staticWc}
          paneId="fast"
          coverage={coverageCounts(rawStaticWordCount, staticWc)}
        />
      </TabsContent>

      <TabsContent value="deep" className="mt-0">
        <div className="mb-4 p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800">
          This is what Deep Crawlers see - they render JavaScript with a headless browser.{' '}
          <strong>{renderedWc.toLocaleString()} words</strong> of main content visible.{' '}
          <LearnMore metricKey="Fast vs Deep Crawlers" variant="inline" tone="neutral" />
        </div>
        <MarkdownPane
          markdown={readabilityMarkdown}
          wordCount={renderedWc}
          paneId="deep"
          coverage={scoredCoverage}
        />
      </TabsContent>
    </Tabs>
  );
}

function CrawlerTabsList() {
  return (
    <TabsList className="mb-6 bg-slate-100 p-1 h-auto" data-testid="crawler-view-tabs">
      <TabsTrigger
        value="fast"
        data-testid="tab-fast-crawler"
        className="flex items-center gap-2 px-4 py-2.5 text-slate-700 has-[:checked]:text-blue-900 has-[:checked]:bg-white has-[:checked]:shadow-sm has-[:checked]:font-semibold"
      >
        <Zap className="h-4 w-4" />
        <div className="text-left">
          <div className="text-sm">Fast Crawlers</div>
          <div className="text-xs font-normal opacity-75">GPTBot, ClaudeBot, PerplexityBot</div>
        </div>
      </TabsTrigger>
      <TabsTrigger
        value="deep"
        data-testid="tab-deep-crawler"
        className="flex items-center gap-2 px-4 py-2.5 text-slate-700 has-[:checked]:text-slate-900 has-[:checked]:bg-white has-[:checked]:shadow-sm has-[:checked]:font-semibold"
      >
        <Search className="h-4 w-4" />
        <div className="text-left">
          <div className="text-sm">Deep Crawlers</div>
          <div className="text-xs font-normal opacity-75">Googlebot</div>
        </div>
      </TabsTrigger>
    </TabsList>
  );
}

function VisibleLinesTabs({
  lines,
  replaced,
}: {
  lines: VisibleTextLine[];
  /** The page replaces its content: Fast Crawlers read the raw HTML's own text, shown as is. */
  replaced: (ContentReplaced & { rawMarkdown: string }) | null;
}) {
  const inRawHtml = lines.filter((line) => !line.missing);
  const fastWords = sumWords(inRawHtml);
  const deepWords = sumWords(lines);
  const missingWords = deepWords - fastWords;

  return (
    <Tabs defaultValue="fast" className="w-full">
      <CrawlerTabsList />

      <TabsContent value="fast" className="mt-0" data-testid="pane-fast">
        {replaced ? (
          <>
            <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
              This is what Fast Crawlers see: the main content of your raw HTML.{' '}
              <strong>{replaced.rawWords.toLocaleString()} words</strong>.{' '}
              <strong>{replaced.hiddenWords.toLocaleString()} of them</strong> are not shown to
              visitors: your page replaces this content with JavaScript, so AI crawlers read a
              different page than your visitors.{' '}
              <LearnMore metricKey="Fast vs Deep Crawlers" variant="inline" tone="blue" />
            </div>
            <MarkdownPane markdown={replaced.rawMarkdown} paneId="fast" coverage={null} />
          </>
        ) : (
          <>
            <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
              This is what Fast Crawlers see: the text on your page that is already in the raw HTML,
              without JavaScript. <strong>{fastWords.toLocaleString()} words</strong>.{' '}
              <LearnMore metricKey="Fast vs Deep Crawlers" variant="inline" tone="blue" />
            </div>
            <LinesPane lines={inRawHtml} paneId="fast" markMissing={false} />
          </>
        )}
      </TabsContent>

      <TabsContent value="deep" className="mt-0" data-testid="pane-deep">
        <div className="mb-4 p-3 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800">
          This is what Deep Crawlers see: all the text a visitor sees after JavaScript runs.{' '}
          <strong>{deepWords.toLocaleString()} words</strong>.
          {missingWords > 0 && (
            <>
              {' '}
              <strong>{missingWords.toLocaleString()} words</strong> are missing from the raw HTML
              and marked &quot;Needs JavaScript&quot;.
            </>
          )}{' '}
          <LearnMore metricKey="Fast vs Deep Crawlers" variant="inline" tone="neutral" />
        </div>
        <LinesPane lines={lines} paneId="deep" markMissing />
      </TabsContent>
    </Tabs>
  );
}
