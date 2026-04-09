import { useState } from 'react';
import DOMPurify from 'dompurify';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Zap, Search, HelpCircle } from 'lucide-react';
import { useHelpPanel } from '@/components/ui/help-panel';

interface ContentViewTabsProps {
  readabilityMarkdown: string;
  readabilityStaticMarkdown?: string | null;
  cleanedHtml?: string | null;
  serverWordCount?: number;
  staticWordCount?: number;
  hasJsGap?: boolean;
  rawStaticWordCount?: number;
  extractedWordCount?: number;
}

function formatMarkdownToHtml(markdown: string): string {
  // Normalize list markers: collapse extra whitespace after - * or digit. to single space
  let html = markdown.replace(/^([-*])\s+/gm, '$1 ').replace(/^(\d+\.)\s+/gm, '$1 ');

  // Collapse blank lines between consecutive list items so they group into one list
  html = html
    .replace(/^([-*] .+)\n\n(?=[-*] )/gm, '$1\n')
    .replace(/^(\d+\. .+)\n\n(?=\d+\. )/gm, '$1\n');

  html = html
    .replace(/^# (.+)$/gm, '<h1 class="text-2xl font-bold mb-4">$1</h1>')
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

/** Renders the AI-visible vs Filtered content coverage bar */
function CoverageBar({
  rawStaticWordCount,
  extractedWordCount,
}: {
  rawStaticWordCount: number;
  extractedWordCount: number;
}) {
  const { openHelp } = useHelpPanel();
  const pct = Math.min(100, Math.round((extractedWordCount / rawStaticWordCount) * 100));
  return (
    <div className="mt-4">
      <div className="relative h-7 bg-slate-300 rounded-full overflow-hidden">
        <div
          className="absolute inset-y-0 left-0 bg-emerald-600 rounded-l-full transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
        <div className="absolute inset-0 flex items-center justify-between">
          <span className="text-xs font-semibold text-white px-3 truncate">
            AI-visible: {extractedWordCount.toLocaleString()} words
          </span>
          <span className="text-xs font-semibold text-slate-800 px-3 truncate text-right">
            Filtered: {(rawStaticWordCount - extractedWordCount).toLocaleString()} words
          </span>
        </div>
      </div>
      <div className="flex items-center justify-between mt-1.5">
        <p className="text-xs text-slate-500">
          Total: {rawStaticWordCount.toLocaleString()} words{' '}
          <span className="text-slate-600">(includes headers, navigation, footer, everything)</span>
        </p>
        <button
          onClick={() => openHelp('Content Visibility')}
          className="flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 transition-colors ml-2 shrink-0"
          title="Learn more about content visibility"
        >
          <HelpCircle className="w-3.5 h-3.5" />
          <span>Learn more</span>
        </button>
      </div>
    </div>
  );
}

/** Renders a single markdown view as formatted content */
function MarkdownPane({
  markdown,
  cleanedHtml,
  wordCount,
  paneId,
  rawStaticWordCount,
  extractedWordCount,
}: {
  markdown: string;
  cleanedHtml?: string | null;
  wordCount?: number;
  paneId: string;
  rawStaticWordCount?: number;
  extractedWordCount?: number;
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
      <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-6 md:p-8">
        <div className="prose prose-base max-w-none prose-headings:text-slate-900 prose-h1:text-2xl prose-h1:font-bold prose-h1:mb-5 prose-h1:mt-2 prose-h2:text-xl prose-h2:font-semibold prose-h2:mb-4 prose-h2:mt-6 prose-h3:text-lg prose-h3:font-medium prose-h3:mb-3 prose-h3:mt-5 prose-p:text-slate-800 prose-p:leading-relaxed prose-p:mb-4 prose-ul:text-slate-800 prose-ul:my-3 prose-ul:pl-8 prose-ol:text-slate-800 prose-ol:my-3 prose-ol:pl-8 prose-li:mb-0.5 prose-li:leading-relaxed prose-strong:text-slate-900 prose-em:text-slate-800 prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline prose-blockquote:border-l-4 prose-blockquote:border-blue-300 prose-blockquote:pl-4 prose-blockquote:text-slate-700 prose-blockquote:italic prose-blockquote:my-4">
          <div
            dangerouslySetInnerHTML={{
              __html: DOMPurify.sanitize(formatMarkdownToHtml(markdown)),
            }}
          />
        </div>
      </div>

      {rawStaticWordCount && extractedWordCount && rawStaticWordCount > 0 && (
        <CoverageBar
          rawStaticWordCount={rawStaticWordCount}
          extractedWordCount={extractedWordCount}
        />
      )}
    </div>
  );
}

export function ContentViewTabs({
  readabilityMarkdown,
  readabilityStaticMarkdown,
  cleanedHtml,
  serverWordCount,
  staticWordCount,
  hasJsGap,
  rawStaticWordCount,
  extractedWordCount,
}: ContentViewTabsProps) {
  const { openHelp } = useHelpPanel();

  // Determine if we have two distinct views
  const hasStaticMarkdown =
    !!readabilityStaticMarkdown && readabilityStaticMarkdown !== readabilityMarkdown;
  const showDualView = hasJsGap && hasStaticMarkdown;

  // Single view - show MarkdownPane
  if (!showDualView) {
    return (
      <MarkdownPane
        markdown={readabilityMarkdown}
        cleanedHtml={cleanedHtml}
        wordCount={serverWordCount}
        paneId="single"
        rawStaticWordCount={rawStaticWordCount}
        extractedWordCount={extractedWordCount}
      />
    );
  }

  // Dual view - Fast Crawler vs Deep Crawler tabs
  const staticWc = staticWordCount ?? countWords(readabilityStaticMarkdown!);
  const renderedWc = serverWordCount ?? countWords(readabilityMarkdown);

  return (
    <Tabs defaultValue="fast" className="w-full">
      <TabsList className="mb-6 bg-slate-100 p-1 h-auto" data-testid="crawler-view-tabs">
        <TabsTrigger
          value="fast"
          data-testid="tab-fast-crawler"
          className="flex items-center gap-2 px-4 py-2.5 text-slate-700 data-[state=active]:text-blue-900 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:font-semibold"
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
          className="flex items-center gap-2 px-4 py-2.5 text-slate-700 data-[state=active]:text-purple-900 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:font-semibold"
        >
          <Search className="h-4 w-4" />
          <div className="text-left">
            <div className="text-sm">Deep Crawlers</div>
            <div className="text-xs font-normal opacity-75">Googlebot</div>
          </div>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="fast" className="mt-0">
        <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
          This is what Fast Crawlers see - they fetch raw HTML without executing JavaScript.{' '}
          <strong>{staticWc.toLocaleString()} words</strong> of main content visible.{' '}
          <button
            onClick={() => openHelp('Fast vs Deep Crawlers')}
            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 transition-colors"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Learn more</span>
          </button>
        </div>
        <MarkdownPane
          markdown={readabilityStaticMarkdown!}
          wordCount={staticWc}
          paneId="fast"
          rawStaticWordCount={rawStaticWordCount}
          extractedWordCount={extractedWordCount}
        />
      </TabsContent>

      <TabsContent value="deep" className="mt-0">
        <div className="mb-4 p-3 bg-purple-50 border border-purple-200 rounded-lg text-sm text-purple-800">
          This is what Deep Crawlers see - they render JavaScript with a headless browser.{' '}
          <strong>{renderedWc.toLocaleString()} words</strong> of main content visible.{' '}
          <button
            onClick={() => openHelp('Fast vs Deep Crawlers')}
            className="inline-flex items-center gap-1 text-purple-600 hover:text-purple-800 transition-colors"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Learn more</span>
          </button>
        </div>
        <MarkdownPane
          markdown={readabilityMarkdown}
          wordCount={renderedWc}
          paneId="deep"
          rawStaticWordCount={rawStaticWordCount}
          extractedWordCount={extractedWordCount}
        />
      </TabsContent>
    </Tabs>
  );
}
