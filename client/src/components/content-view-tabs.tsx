import { useState } from "react";
import DOMPurify from "dompurify";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Copy, Check, ExternalLink, Zap, Search } from "lucide-react";

interface ContentViewTabsProps {
  readabilityMarkdown: string;
  readabilityStaticMarkdown?: string | null;
  cleanedHtml?: string | null;
  serverWordCount?: number;
  staticWordCount?: number;
  hasJsGap?: boolean;
}

function formatMarkdownToHtml(markdown: string): string {
  let html = markdown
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

  html = html
    .replace(/\n\n/g, "</p><p class='mb-3'>")
    .replace(/\n/g, "<br>");

  return html;
}

function countWords(text: string): number {
  return text
    .split(/\s+/)
    .filter((word) => word.length > 0).length;
}

/** Renders a single markdown view with formatted/raw tabs and copy */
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
  const [viewMode, setViewMode] = useState<string>("formatted");
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    let textToCopy = "";
    if (viewMode === "formatted") {
      textToCopy = markdown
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
    } else if (viewMode === "markdown") {
      textToCopy = markdown || "";
    } else if (viewMode === "html") {
      textToCopy = cleanedHtml || "";
    }

    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy:", err);
    }
  };

  const handleViewInBrowser = () => {
    if (!cleanedHtml) return;
    const blob = new Blob([cleanedHtml], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
  };

  const displayWordCount = wordCount ?? countWords(markdown);

  return (
    <div>
      <Tabs
        defaultValue="formatted"
        className="w-full"
        onValueChange={setViewMode}
      >
        <TabsList className="mb-4 bg-slate-200" data-testid={`content-view-tabs-${paneId}`}>
          <TabsTrigger
            value="formatted"
            data-testid={`tab-formatted-${paneId}`}
            className="text-slate-700 data-[state=active]:text-slate-900 data-[state=active]:bg-white data-[state=active]:font-semibold"
          >
            Formatted Content
          </TabsTrigger>
          <TabsTrigger
            value="markdown"
            data-testid={`tab-markdown-${paneId}`}
            className="text-slate-700 data-[state=active]:text-slate-900 data-[state=active]:bg-white data-[state=active]:font-semibold"
          >
            Markdown
          </TabsTrigger>
          {cleanedHtml && (
            <TabsTrigger
              value="html"
              data-testid={`tab-html-${paneId}`}
              className="text-slate-700 data-[state=active]:text-slate-900 data-[state=active]:bg-white data-[state=active]:font-semibold"
            >
              Clean HTML
            </TabsTrigger>
          )}
        </TabsList>

        <TabsContent value="formatted" className="mt-0">
          <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-6 md:p-8">
            <div className="prose prose-base max-w-none prose-headings:text-slate-900 prose-h1:text-2xl prose-h1:font-bold prose-h1:mb-5 prose-h1:mt-2 prose-h2:text-xl prose-h2:font-semibold prose-h2:mb-4 prose-h2:mt-6 prose-h3:text-lg prose-h3:font-medium prose-h3:mb-3 prose-h3:mt-5 prose-p:text-slate-800 prose-p:leading-relaxed prose-p:mb-4 prose-ul:text-slate-800 prose-ul:my-3 prose-ul:pl-8 prose-ol:text-slate-800 prose-ol:my-3 prose-ol:pl-8 prose-li:mb-0.5 prose-li:leading-relaxed prose-strong:text-slate-900 prose-em:text-slate-800 prose-a:text-blue-700 prose-a:no-underline hover:prose-a:underline prose-blockquote:border-l-4 prose-blockquote:border-blue-300 prose-blockquote:pl-4 prose-blockquote:text-slate-700 prose-blockquote:italic prose-blockquote:my-4">
              <div
                dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(formatMarkdownToHtml(markdown)),
                }}
              />
            </div>
          </div>
        </TabsContent>

        <TabsContent value="markdown" className="mt-0">
          <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-4">
            <pre className="text-slate-800 text-sm font-mono whitespace-pre-wrap">
              {markdown}
            </pre>
          </div>
        </TabsContent>

        {cleanedHtml && (
          <TabsContent value="html" className="mt-0">
            <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-4">
              <pre className="text-slate-800 text-sm font-mono whitespace-pre-wrap">
                {cleanedHtml}
              </pre>
            </div>
          </TabsContent>
        )}
      </Tabs>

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

      <div className="flex justify-end gap-2 mt-4">
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          data-testid={`button-copy-${paneId}`}
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 mr-1" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-4 h-4 mr-1" />
              Copy
            </>
          )}
        </Button>
        {viewMode === "html" && cleanedHtml && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleViewInBrowser}
            data-testid={`button-view-browser-${paneId}`}
          >
            <ExternalLink className="w-4 h-4 mr-1" />
            View in Browser
          </Button>
        )}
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
}: ContentViewTabsProps) {
  const [crawlerView, setCrawlerView] = useState<string>("fast");

  // Determine if we have two distinct views
  const hasStaticMarkdown = !!readabilityStaticMarkdown && readabilityStaticMarkdown !== readabilityMarkdown;
  const showDualView = hasJsGap && hasStaticMarkdown;

  // Single view — no JS gap or same content for both
  if (!showDualView) {
    return (
      <div>
        {!hasJsGap && readabilityStaticMarkdown && (
          <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
            Both Fast Crawlers and Deep Crawlers see the same content — your page doesn't rely on JavaScript for main content.
          </div>
        )}
        <MarkdownPane
          markdown={readabilityMarkdown}
          cleanedHtml={cleanedHtml}
          wordCount={serverWordCount}
          paneId="single"
        />
      </div>
    );
  }

  // Dual view — Fast Crawler vs Deep Crawler tabs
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
    </Tabs>
  );
}
