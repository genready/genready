import { useState } from "react";
import DOMPurify from "dompurify";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Copy, Check, ExternalLink } from "lucide-react";

interface ContentViewTabsProps {
  readabilityMarkdown: string;
  cleanedHtml?: string | null;
  serverWordCount?: number;
}

export function ContentViewTabs({
  readabilityMarkdown,
  cleanedHtml,
  serverWordCount,
}: ContentViewTabsProps) {
  const [activeTab, setActiveTab] = useState<string>("formatted");
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    let textToCopy = "";
    if (activeTab === "formatted") {
      textToCopy = readabilityMarkdown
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
    } else if (activeTab === "markdown") {
      textToCopy = readabilityMarkdown || "";
    } else if (activeTab === "html") {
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

  const formatMarkdownToHtml = (markdown: string): string => {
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
        .split('\n')
        .filter(line => line.trim())
        .map(line => `<li class="ml-4">${line.replace(/^[-*] /, '')}</li>`)
        .join('\n');
      return `<ul class="list-disc pl-4 my-1">\n${items}\n</ul>`;
    });

    html = html.replace(/((?:^\d+\. .+$\n?)+)/gm, (match) => {
      const items = match
        .split('\n')
        .filter(line => line.trim())
        .map(line => `<li class="ml-4">${line.replace(/^\d+\. /, '')}</li>`)
        .join('\n');
      return `<ol class="list-decimal pl-4 my-1">\n${items}\n</ol>`;
    });

    html = html
      .replace(/\n\n/g, "</p><p class='mb-3'>")
      .replace(/\n/g, "<br>");

    return html;
  };

  return (
    <Tabs
      defaultValue="formatted"
      className="w-full"
      onValueChange={setActiveTab}
    >
      <TabsList className="mb-4 bg-slate-200" data-testid="content-view-tabs">
        <TabsTrigger
          value="formatted"
          data-testid="tab-formatted-content"
          className="text-slate-700 data-[state=active]:text-slate-900 data-[state=active]:bg-white data-[state=active]:font-semibold"
        >
          Formatted Content
        </TabsTrigger>
        <TabsTrigger
          value="markdown"
          data-testid="tab-raw-markdown"
          className="text-slate-700 data-[state=active]:text-slate-900 data-[state=active]:bg-white data-[state=active]:font-semibold"
        >
          Markdown
        </TabsTrigger>
        {cleanedHtml && (
          <TabsTrigger
            value="html"
            data-testid="tab-clean-html"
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
                __html: DOMPurify.sanitize(formatMarkdownToHtml(readabilityMarkdown)),
              }}
            />
          </div>
        </div>
      </TabsContent>

      <TabsContent value="markdown" className="mt-0">
        <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-4">
          <pre className="text-slate-800 text-sm font-mono whitespace-pre-wrap">
            {readabilityMarkdown}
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

      <div className="mt-4 p-3 bg-slate-50 rounded-lg">
        <div className="flex items-center gap-3 text-sm text-slate-600">
          <div>
            <span className="font-medium">Main content:</span>{' '}
            <span className="text-emerald-600">{(serverWordCount ?? readabilityMarkdown.split(/\s+/).filter(word => word.length > 0).length).toLocaleString()} words</span>
            <span className="text-slate-400 ml-1">(excluding navigation, footer, sidebars)</span>
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2 mt-4">
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          data-testid="button-copy-content"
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
        {activeTab === "html" && cleanedHtml && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleViewInBrowser}
            data-testid="button-view-in-browser"
          >
            <ExternalLink className="w-4 h-4 mr-1" />
            View in Browser
          </Button>
        )}
      </div>
    </Tabs>
  );
}
