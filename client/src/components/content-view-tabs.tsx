import { useState } from "react";
import DOMPurify from "dompurify";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Copy, Check, Zap, Search, BarChart3 } from "lucide-react";

interface ContentViewTabsProps {
  readabilityMarkdown: string;
  readabilityStaticMarkdown?: string | null;
  cleanedHtml?: string | null;
  serverWordCount?: number;
  staticWordCount?: number;
  hasJsGap?: boolean;
  sentenceDensityData?: { text: string; density: number; class: 'high' | 'medium' | 'low' }[];
  sentenceRedundancyPairs?: { sentenceA: string; sentenceB: string; similarity: number }[];
}

function formatMarkdownToHtml(markdown: string): string {
  // Normalize list markers: collapse extra whitespace after - * or digit. to single space
  let html = markdown
    .replace(/^([-*])\s+/gm, '$1 ')
    .replace(/^(\d+\.)\s+/gm, '$1 ');

  // Collapse blank lines between consecutive list items so they group into one list
  html = html
    .replace(/^([-*] .+)\n\n(?=[-*] )/gm, '$1\n')
    .replace(/^(\d+\. .+)\n\n(?=\d+\. )/gm, '$1\n');

  html = html
    .replace(/^# (.+)$/gm, '<h1 class="text-2xl font-bold mb-4">$1</h1>')
    .replace(/^## (.+)$/gm, '<h2 class="text-xl font-semibold mb-3">$1</h2>')
    .replace(/^### (.+)$/gm, '<h3 class="text-lg font-medium mb-2">$1</h3>')
    .replace(/^#### (.+)$/gm, "<h4>$1</h4>")
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^*]+?)\*(?!\*)/g, "<em>$1</em>")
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
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => `<li class="ml-4">${line.replace(/^[-*] /, "")}</li>`)
      .join("\n");
    return `<ul class="list-disc pl-4 my-1">\n${items}\n</ul>`;
  });

  html = html.replace(/((?:^\d+\. .+$\n?)+)/gm, (match) => {
    const items = match
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => `<li class="ml-4">${line.replace(/^\d+\. /, "")}</li>`)
      .join("\n");
    return `<ol class="list-decimal pl-4 my-1">\n${items}\n</ol>`;
  });

  // Convert paragraph breaks and newlines, but skip newlines inside list/ol tags
  html = html
    .replace(/\n\n/g, "</p><p class='mb-3'>")
    .replace(/(<\/li>)\n/g, "$1")
    .replace(/\n(<li[\s>])/g, "$1")
    .replace(/(<ul[^>]*>)\n/g, "$1")
    .replace(/\n(<\/ul>)/g, "$1")
    .replace(/(<ol[^>]*>)\n/g, "$1")
    .replace(/\n(<\/ol>)/g, "$1")
    .replace(/(<\/ul>)\n/g, "$1")
    .replace(/(<\/ol>)\n/g, "$1")
    .replace(/\n/g, "<br>");

  return html;
}

function countWords(text: string): number {
  return text
    .split(/\s+/)
    .filter((word) => word.length > 0).length;
}

/** Renders a single markdown view as formatted content (labeled "Markdown") */
function MarkdownPane({
  markdown,
  cleanedHtml,
  wordCount,
  paneId,
}: {
  markdown: string;
  cleanedHtml?: string | null;
  wordCount?: number;
  paneId: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const textToCopy = markdown
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/\*(.+?)\*/g, "$1")
      .replace(/\[(.+?)\]\(.+?\)/g, "$1")
      .replace(/^>\s+/gm, "")
      .replace(/^[\*\-]\s+/gm, "")
      .replace(/^\d+\.\s+/gm, "")
      .replace(/`(.+?)`/g, "$1")
      .replace(/```[\s\S]*?```/g, "")
      .trim();

    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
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

      <div className="mt-4 p-3 bg-slate-50 rounded-lg">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <div>
            <span className="font-medium">Main content:</span>{" "}
            <span className="text-emerald-600">
              {displayWordCount.toLocaleString()} words
            </span>
            <span className="text-slate-400 ml-1">
              (excluding navigation, footer, sidebars)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Renders the signal heatmap view */
function HeatmapPane({
  sentences,
  redundancyPairs,
}: {
  sentences: { text: string; density: number; class: 'high' | 'medium' | 'low' }[];
  redundancyPairs?: { sentenceA: string; sentenceB: string; similarity: number }[];
}) {
  const total = sentences.length;
  const highCount = sentences.filter(s => s.class === 'high').length;
  const mediumCount = sentences.filter(s => s.class === 'medium').length;
  const lowCount = sentences.filter(s => s.class === 'low').length;
  const highPct = total > 0 ? Math.round((highCount / total) * 100) : 0;
  const mediumPct = total > 0 ? Math.round((mediumCount / total) * 100) : 0;
  const lowPct = total > 0 ? Math.round((lowCount / total) * 100) : 0;

  // Build a set of sentence texts that appear in redundancy pairs
  const redundantTexts = new Set<string>();
  if (redundancyPairs) {
    for (const pair of redundancyPairs) {
      if (pair.similarity > 0.85) {
        redundantTexts.add(pair.sentenceA);
        redundantTexts.add(pair.sentenceB);
      }
    }
  }

  const classStyles = {
    high: 'bg-emerald-100 border-l-2 border-emerald-500',
    medium: 'bg-amber-50 border-l-2 border-amber-400',
    low: 'bg-red-50 border-l-2 border-red-400',
  };

  return (
    <div>
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 mb-4 p-3 bg-slate-50 rounded-lg border border-slate-100">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Legend:</span>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-emerald-200 border border-emerald-500" />
          <span className="text-xs text-slate-600">High signal (≥0.25)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-amber-100 border border-amber-400" />
          <span className="text-xs text-slate-600">Medium (0.10–0.25)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-red-100 border border-red-400" />
          <span className="text-xs text-slate-600">Low signal (&lt;0.10)</span>
        </div>
        {redundantTexts.size > 0 && (
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm border-2 border-dashed border-orange-400 bg-orange-50" />
            <span className="text-xs text-slate-600">🔁 Repetitive</span>
          </div>
        )}
      </div>

      {/* Summary stats */}
      <div className="flex flex-wrap gap-3 mb-4 text-sm">
        <span className="text-emerald-700 font-medium">{highPct}% high signal</span>
        <span className="text-slate-300">·</span>
        <span className="text-amber-700 font-medium">{mediumPct}% medium</span>
        <span className="text-slate-300">·</span>
        <span className="text-red-600 font-medium">{lowPct}% low signal</span>
      </div>

      {/* Sentences */}
      <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-4 space-y-1">
        {sentences.map((sent, i) => {
          const isRedundant = redundantTexts.has(sent.text);
          return (
            <div
              key={i}
              className={`px-3 py-1.5 rounded text-sm text-slate-800 leading-relaxed ${classStyles[sent.class]} ${isRedundant ? 'border-2 border-dashed !border-orange-400' : ''} group relative`}
            >
              {isRedundant && (
                <span className="inline-block text-[10px] bg-orange-100 text-orange-700 font-medium rounded px-1.5 py-0.5 mr-1.5 align-middle">🔁 Repetitive</span>
              )}
              {sent.text}
              <span className="invisible group-hover:visible absolute -top-7 left-2 z-10 px-2 py-1 text-xs bg-slate-800 text-white rounded shadow-lg whitespace-nowrap">
                Density: {sent.density.toFixed(3)}
              </span>
            </div>
          );
        })}
      </div>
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
  sentenceDensityData,
  sentenceRedundancyPairs,
}: ContentViewTabsProps) {
  const [crawlerView, setCrawlerView] = useState<string>("fast");

  // Determine if we have two distinct views
  const hasStaticMarkdown = !!readabilityStaticMarkdown && readabilityStaticMarkdown !== readabilityMarkdown;
  const showDualView = hasJsGap && hasStaticMarkdown;
  const hasHeatmap = sentenceDensityData && sentenceDensityData.length > 0;

  // Single view — no JS gap or same content for both
  if (!showDualView) {
    // Even in single view, show tabs if heatmap data is available
    if (hasHeatmap) {
      return (
        <Tabs defaultValue="content" className="w-full">
          <TabsList className="mb-6 bg-slate-100 p-1 h-auto">
            <TabsTrigger
              value="content"
              className="flex items-center gap-2 px-4 py-2.5 text-slate-700 data-[state=active]:text-blue-900 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:font-semibold"
            >
              <Search className="h-4 w-4" />
              <span className="text-sm">Content View</span>
            </TabsTrigger>
            <TabsTrigger
              value="heatmap"
              className="flex items-center gap-2 px-4 py-2.5 text-slate-700 data-[state=active]:text-emerald-900 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:font-semibold"
            >
              <BarChart3 className="h-4 w-4" />
              <span className="text-sm">Signal Heatmap</span>
            </TabsTrigger>
          </TabsList>
          <TabsContent value="content" className="mt-0">
            <MarkdownPane
              markdown={readabilityMarkdown}
              cleanedHtml={cleanedHtml}
              wordCount={serverWordCount}
              paneId="single"
            />
          </TabsContent>
          <TabsContent value="heatmap" className="mt-0">
            <HeatmapPane sentences={sentenceDensityData} redundancyPairs={sentenceRedundancyPairs} />
          </TabsContent>
        </Tabs>
      );
    }

    return (
      <div>
        <MarkdownPane
          markdown={readabilityMarkdown}
          cleanedHtml={cleanedHtml}
          wordCount={serverWordCount}
          paneId="single"
        />
      </div>
    );
  }

  // Dual view — Fast Crawler vs Deep Crawler tabs (+ heatmap)
  const staticWc = staticWordCount ?? countWords(readabilityStaticMarkdown!);
  const renderedWc = serverWordCount ?? countWords(readabilityMarkdown);

  return (
    <Tabs defaultValue="fast" className="w-full" onValueChange={setCrawlerView}>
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
        {hasHeatmap && (
          <TabsTrigger
            value="heatmap"
            className="flex items-center gap-2 px-4 py-2.5 text-slate-700 data-[state=active]:text-emerald-900 data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:font-semibold"
          >
            <BarChart3 className="h-4 w-4" />
            <div className="text-left">
              <div className="text-sm">Signal Heatmap</div>
              <div className="text-xs font-normal opacity-75">Sentence density</div>
            </div>
          </TabsTrigger>
        )}
      </TabsList>

      <TabsContent value="fast" className="mt-0">
        <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
          This is what Fast Crawlers see — they fetch raw HTML without executing JavaScript.{" "}
          <strong>{staticWc.toLocaleString()} words</strong> of main content visible.
        </div>
        <MarkdownPane
          markdown={readabilityStaticMarkdown!}
          wordCount={staticWc}
          paneId="fast"
        />
      </TabsContent>

      <TabsContent value="deep" className="mt-0">
        <div className="mb-4 p-3 bg-purple-50 border border-purple-200 rounded-lg text-sm text-purple-800">
          This is what Deep Crawlers see — they render JavaScript with a headless browser.{" "}
          <strong>{renderedWc.toLocaleString()} words</strong> of main content visible.
        </div>
        <MarkdownPane
          markdown={readabilityMarkdown}
          cleanedHtml={cleanedHtml}
          wordCount={renderedWc}
          paneId="deep"
        />
      </TabsContent>

      {hasHeatmap && (
        <TabsContent value="heatmap" className="mt-0">
          <HeatmapPane sentences={sentenceDensityData} redundancyPairs={sentenceRedundancyPairs} />
        </TabsContent>
      )}
    </Tabs>
  );
}
