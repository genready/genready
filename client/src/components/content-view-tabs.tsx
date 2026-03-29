import { useState } from "react";
import DOMPurify from "dompurify";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Copy, Check, Zap, Search, HelpCircle } from "lucide-react";
import { useHelpPanel } from "@/components/ui/help-panel";

interface SentenceDensityItem {
  text: string;
  density: number;
  class: 'high' | 'medium' | 'low';
  entities?: string[];
  entityBreakdown?: {
    names: string[];
    stats: string[];
    numbers: string[];
    terms: string[];
  };
  fillerWords?: string[];
  suggestion?: string;
  claimScore?: number;
  blockType?: 'heading' | 'paragraph' | 'list-item' | 'blockquote';
  blockIndex?: number;
  headingLevel?: number;
  sectionHeading?: string;
}

/** Renders entity breakdown badges when available, otherwise falls back to count */
function EntityBadges({ sent }: { sent: SentenceDensityItem }) {
  const eb = sent.entityBreakdown;
  if (!eb) {
    // Fallback for old reports
    const count = sent.entities?.length ?? 0;
    return <>{count} {count === 1 ? 'detail' : 'details'}</>;
  }
  const parts: React.ReactNode[] = [];
  if (eb.names.length > 0) parts.push(<span key="n" className="text-blue-600">{eb.names.length} {eb.names.length === 1 ? 'name' : 'names'}</span>);
  if (eb.stats.length > 0) parts.push(<span key="s" className="text-emerald-600">{eb.stats.length} {eb.stats.length === 1 ? 'stat' : 'stats'}</span>);
  if (eb.numbers.length > 0) parts.push(<span key="nu" className="text-violet-600">{eb.numbers.length} {eb.numbers.length === 1 ? 'number' : 'numbers'}</span>);
  if (eb.terms.length > 0) parts.push(<span key="t" className="text-slate-500">{eb.terms.length} {eb.terms.length === 1 ? 'term' : 'terms'}</span>);
  if (parts.length === 0) parts.push(<span key="z" className="text-red-400">0 details</span>);
  return <>{parts.reduce<React.ReactNode>((prev, curr, i) => <>{prev}{i > 0 ? ' · ' : ''}{curr}</>, null)}</>;
}

/** Renders actual entity words in tooltip, grouped by category */
function EntityTooltipDetail({ sent }: { sent: SentenceDensityItem }) {
  const eb = sent.entityBreakdown;
  if (!eb) {
    // Fallback for old reports
    const fallback = sent.entities?.join(', ');
    return <span className="text-slate-300">{fallback || '0 details'}</span>;
  }
  const groups: React.ReactNode[] = [];
  if (eb.names.length > 0) groups.push(<span key="n" className="text-blue-300">📛 {eb.names.join(', ')}</span>);
  if (eb.stats.length > 0) groups.push(<span key="s" className="text-emerald-300">📊 {eb.stats.join(', ')}</span>);
  if (eb.numbers.length > 0) groups.push(<span key="nu" className="text-violet-300">🔢 {eb.numbers.join(', ')}</span>);
  if (eb.terms.length > 0) groups.push(<span key="t" className="text-slate-300">🔬 {eb.terms.join(', ')}</span>);
  if (groups.length === 0) return <span className="text-slate-400">0 details</span>;

  // Check total length to decide layout
  const totalLen = [
    ...(eb.names.length > 0 ? [eb.names.join(', ')] : []),
    ...(eb.stats.length > 0 ? [eb.stats.join(', ')] : []),
    ...(eb.numbers.length > 0 ? [eb.numbers.join(', ')] : []),
    ...(eb.terms.length > 0 ? [eb.terms.join(', ')] : []),
  ].join('  ').length;

  if (totalLen > 60) {
    return <>{groups.reduce<React.ReactNode>((prev, curr, i) => <>{prev}{i > 0 ? <br/> : ''}{curr}</>, null)}</>;
  }
  return <>{groups.reduce<React.ReactNode>((prev, curr, i) => <>{prev}{i > 0 ? '  ' : ''}{curr}</>, null)}</>;
}

interface ContentViewTabsProps {
  readabilityMarkdown: string;
  readabilityStaticMarkdown?: string | null;
  cleanedHtml?: string | null;
  serverWordCount?: number;
  staticWordCount?: number;
  hasJsGap?: boolean;
  sentenceDensityData?: SentenceDensityItem[];
  sentenceRedundancyPairs?: { sentenceA: string; sentenceB: string; similarity: number }[];
  rawStaticWordCount?: number;
  extractedWordCount?: number;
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

/**
 * Highlight entities and filler words within sentence text.
 * Returns an array of React elements with appropriate styling.
 */
function HighlightedSentence({ text, entities, fillerWords, showEntities = true, showFillers = true }: {
  text: string;
  entities?: string[];
  fillerWords?: string[];
  showEntities?: boolean;
  showFillers?: boolean;
}) {
  const activeEntities = showEntities ? entities : undefined;
  const activeFillers = showFillers ? fillerWords : undefined;

  if ((!activeEntities || activeEntities.length === 0) && (!activeFillers || activeFillers.length === 0)) {
    return <>{text}</>;
  }

  // Build a list of ranges to highlight
  type HighlightRange = { start: number; end: number; type: 'entity' | 'filler'; match: string };
  const ranges: HighlightRange[] = [];
  const lowerText = text.toLowerCase();

  // Find filler words first (they take priority for styling)
  if (activeFillers) {
    for (const filler of activeFillers) {
      const regex = new RegExp(`\\b${filler.replace(/\s+/g, '\\s+')}\\b`, 'gi');
      let match;
      while ((match = regex.exec(text)) !== null) {
        ranges.push({ start: match.index, end: match.index + match[0].length, type: 'filler', match: match[0] });
      }
    }
  }

  // Find entities
  if (activeEntities) {
    for (const entity of activeEntities) {
      const escaped = entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escaped}\\b`, 'gi');
      let match;
      while ((match = regex.exec(text)) !== null) {
        // Don't overlap with filler ranges
        const overlaps = ranges.some(r => r.type === 'filler' && match!.index < r.end && (match!.index + match![0].length) > r.start);
        if (!overlaps) {
          ranges.push({ start: match.index, end: match.index + match[0].length, type: 'entity', match: match[0] });
        }
      }
    }
  }

  if (ranges.length === 0) return <>{text}</>;

  // Sort by start position
  ranges.sort((a, b) => a.start - b.start);

  // Remove overlapping ranges (keep first)
  const cleaned: HighlightRange[] = [];
  for (const r of ranges) {
    if (cleaned.length === 0 || r.start >= cleaned[cleaned.length - 1].end) {
      cleaned.push(r);
    }
  }

  // Build result
  const parts: React.ReactNode[] = [];
  let lastEnd = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const r = cleaned[i];
    if (r.start > lastEnd) {
      parts.push(text.slice(lastEnd, r.start));
    }
    if (r.type === 'entity') {
      parts.push(
        <span key={`e-${i}`} className="rounded px-0.5 text-[0.85em] font-medium bg-blue-100 text-blue-900">
          {r.match}
        </span>
      );
    } else {
      parts.push(
        <span key={`f-${i}`} className="underline decoration-wavy decoration-orange-400 text-orange-700">
          {r.match}
        </span>
      );
    }
    lastEnd = r.end;
  }
  if (lastEnd < text.length) {
    parts.push(text.slice(lastEnd));
  }

  return <>{parts}</>;
}

/** Renders the signal heatmap view */
function HeatmapPane({
  sentences,
  redundancyPairs,
  markdown,
  wordCount,
  rawStaticWordCount,
  extractedWordCount,
}: {
  sentences: SentenceDensityItem[];
  redundancyPairs?: { sentenceA: string; sentenceB: string; similarity: number }[];
  markdown?: string;
  wordCount?: number;
  rawStaticWordCount?: number;
  extractedWordCount?: number;
}) {
  const [copied, setCopied] = useState(false);
  const [expandedSuggestions, setExpandedSuggestions] = useState<Set<number>>(new Set());
  const { openHelp } = useHelpPanel();

  // Per-class signal toggles (all off by default)
  const [showHigh, setShowHigh] = useState(true);
  const [showMedium, setShowMedium] = useState(true);
  const [showLow, setShowLow] = useState(true);
  const [showEntities, setShowEntities] = useState(false);
  const [showFillers, setShowFillers] = useState(false);
  const [showRedundancy, setShowRedundancy] = useState(false);

  const total = sentences.length;
  const highCount = sentences.filter(s => s.class === 'high').length;
  const mediumCount = sentences.filter(s => s.class === 'medium').length;
  const lowCount = sentences.filter(s => s.class === 'low').length;
  const highPct = total > 0 ? Math.round((highCount / total) * 100) : 0;
  const mediumPct = total > 0 ? Math.round((mediumCount / total) * 100) : 0;
  const lowPct = total > 0 ? Math.round((lowCount / total) * 100) : 0;

  const totalEntities = sentences.reduce((sum, s) => sum + (s.entities?.length || 0), 0);
  const totalFillers = sentences.reduce((sum, s) => sum + (s.fillerWords?.length || 0), 0);

  // Entity breakdown totals (for new reports with entityBreakdown)
  const hasBreakdown = sentences.length > 0 && !!sentences[0]?.entityBreakdown;
  const totalNames = hasBreakdown ? sentences.reduce((s, sent) => s + (sent.entityBreakdown?.names.length ?? 0), 0) : 0;
  const totalStats = hasBreakdown ? sentences.reduce((s, sent) => s + (sent.entityBreakdown?.stats.length ?? 0), 0) : 0;
  const totalNumbers = hasBreakdown ? sentences.reduce((s, sent) => s + (sent.entityBreakdown?.numbers.length ?? 0), 0) : 0;
  const totalTerms = hasBreakdown ? sentences.reduce((s, sent) => s + (sent.entityBreakdown?.terms.length ?? 0), 0) : 0;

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

  /** Compute per-sentence style based on active toggles */
  const getClassStyle = (sent: SentenceDensityItem) => {
    if (sent.class === 'high' && showHigh) return 'bg-emerald-200/80 ring-1 ring-emerald-400/40';
    if (sent.class === 'medium' && showMedium) return 'bg-amber-200/70 ring-1 ring-amber-400/40';
    if (sent.class === 'low' && showLow) return 'bg-red-200/60 ring-1 ring-red-400/40';
    return '';
  };

  const shouldShowRedundancyOutline = (sent: SentenceDensityItem) =>
    showRedundancy && redundantTexts.has(sent.text);

  const toggleSuggestion = (idx: number) => {
    setExpandedSuggestions(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const hasStructuredData = sentences.length > 0 && (sentences[0] as any).blockType;

  const renderSentenceInline = (sent: SentenceDensityItem, idx: number) => {
    const isRedundant = shouldShowRedundancyOutline(sent);
    const hasSuggestion = sent.suggestion || (redundantTexts.has(sent.text));
    const suggestionText = redundantTexts.has(sent.text) ? (sent.suggestion ? `${sent.suggestion}. Similar to nearby sentence.` : 'Similar to nearby sentence.') : sent.suggestion;
    const style = getClassStyle(sent);

    return (
      <span
        key={idx}
        className={`inline px-1 py-0.5 rounded text-[15px] leading-relaxed ${style} ${isRedundant ? 'outline outline-2 outline-dashed outline-orange-400' : ''} group/sent relative`}
      >
        {isRedundant && (
          <span className="inline text-[10px] bg-orange-100 text-orange-700 font-medium rounded px-1 py-0.5 mr-1">🔁</span>
        )}
        <HighlightedSentence text={sent.text} entities={sent.entities} fillerWords={sent.fillerWords} showEntities={showEntities} showFillers={showFillers} />
        {(suggestionText || (sent.fillerWords?.length ?? 0) > 0) && (
          <span className={`invisible group-hover/sent:visible absolute -top-10 left-0 z-20 px-2.5 py-1.5 text-xs bg-slate-800 text-white rounded shadow-lg max-w-md w-max break-words`}>
            {suggestionText && <span className="text-amber-300">💡 {suggestionText}</span>}
            {suggestionText && (sent.fillerWords?.length ?? 0) > 0 && ' · '}
            {(sent.fillerWords?.length ?? 0) > 0 && `${sent.fillerWords!.length} fluff`}
          </span>
        )}
        {hasSuggestion && (
          <button
            onClick={() => toggleSuggestion(idx)}
            className="inline-flex items-center ml-1 text-[10px] text-amber-600 hover:text-amber-800 cursor-pointer align-middle"
            title={suggestionText}
          >
            💡
          </button>
        )}
        {hasSuggestion && expandedSuggestions.has(idx) && (
          <span className="block text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1 mb-1">
            {suggestionText}
          </span>
        )}
      </span>
    );
  };

  const renderFromStructuredData = () => {
    let globalIdx = 0;
    const elements: React.ReactNode[] = [];

    let currentBlockIdx = -1;
    let currentBlockSentences: { sent: SentenceDensityItem & { blockType?: string; blockIndex?: number; headingLevel?: number }; idx: number }[] = [];

    const flushBlock = () => {
      if (currentBlockSentences.length === 0) return;
      const first = currentBlockSentences[0].sent;
      const blockType = (first as any).blockType || 'paragraph';
      const headingLevel = (first as any).headingLevel;

      if (blockType === 'heading') {
        const headingClasses: Record<number, string> = {
          1: 'text-2xl font-bold mb-3 mt-4 text-slate-900',
          2: 'text-xl font-semibold mb-2 mt-5 text-slate-900',
          3: 'text-lg font-medium mb-2 mt-4 text-slate-800',
          4: 'text-base font-medium mb-1.5 mt-3 text-slate-800',
          5: 'text-sm font-medium mb-1 mt-2 text-slate-700',
          6: 'text-sm font-medium mb-1 mt-2 text-slate-700',
        };
        const Tag = `h${headingLevel || 3}` as keyof JSX.IntrinsicElements;
        elements.push(
          <Tag key={`h-${currentBlockIdx}`} className={headingClasses[headingLevel || 3]}>
            {first.text.replace(/\*\*(.+?)\*\*/g, '$1')}
          </Tag>
        );
      } else if (blockType === 'list-item') {
        elements.push(
          <div key={`li-${currentBlockIdx}`} className="flex gap-2 rounded px-3 py-1 mb-0.5">
            <span className="text-slate-400 select-none">•</span>
            <span className="text-[15px] text-slate-800 leading-relaxed">
              {currentBlockSentences.map(({ sent, idx }) => renderSentenceInline(sent, idx))}
            </span>
          </div>
        );
      } else if (blockType === 'blockquote') {
        elements.push(
          <div key={`bq-${currentBlockIdx}`} className="border-l-4 border-blue-200 pl-4 my-1 text-sm text-slate-600 italic">
            {currentBlockSentences.map(({ sent, idx }) => renderSentenceInline(sent, idx))}
          </div>
        );
      } else {
        elements.push(
          <p key={`p-${currentBlockIdx}`} className="mb-2 text-[15px] text-slate-800 leading-relaxed">
            {currentBlockSentences.map(({ sent, idx }, si) => (
              <span key={si}>
                {renderSentenceInline(sent, idx)}
                {si < currentBlockSentences.length - 1 ? ' ' : ''}
              </span>
            ))}
          </p>
        );
      }

      currentBlockSentences = [];
    };

    for (const sent of sentences) {
      const blockIdx = (sent as any).blockIndex ?? -1;
      if (blockIdx !== currentBlockIdx) {
        flushBlock();
        currentBlockIdx = blockIdx;
      }
      currentBlockSentences.push({ sent, idx: globalIdx++ });
    }

    flushBlock();
    return elements;
  };

  // Flat fallback (when no markdown available)
  const renderFlatSentences = () => {
    return sentences.map((sent, i) => {
      const isRedundant = shouldShowRedundancyOutline(sent);
      const hasSuggestion = sent.suggestion || redundantTexts.has(sent.text);
      const suggestionText = redundantTexts.has(sent.text) ? (sent.suggestion ? `${sent.suggestion}. Similar to nearby sentence.` : 'Similar to nearby sentence.') : sent.suggestion;
      const style = getClassStyle(sent);

      return (
        <div
          key={i}
          className={`px-3 py-1.5 rounded text-[15px] text-slate-800 leading-relaxed ${style} ${isRedundant ? 'border-2 border-dashed !border-orange-400' : ''} group relative`}
        >
          {isRedundant && (
            <span className="inline-block text-[10px] bg-orange-100 text-orange-700 font-medium rounded px-1.5 py-0.5 mr-1.5 align-middle">🔁 Repetitive</span>
          )}
          <HighlightedSentence text={sent.text} entities={sent.entities} fillerWords={sent.fillerWords} showEntities={showEntities} showFillers={showFillers} />
          {(suggestionText || (sent.fillerWords?.length ?? 0) > 0) && (
            <span className={`invisible group-hover:visible absolute -top-10 left-2 z-10 px-2.5 py-1.5 text-xs bg-slate-800 text-white rounded shadow-lg max-w-md w-max break-words`}>
              {suggestionText && <span className="text-amber-300">💡 {suggestionText}</span>}
              {suggestionText && (sent.fillerWords?.length ?? 0) > 0 && ' · '}
              {(sent.fillerWords?.length ?? 0) > 0 && `${sent.fillerWords!.length} fluff`}
            </span>
          )}
          {hasSuggestion && (
            <button
              onClick={() => toggleSuggestion(i)}
              className="inline-flex items-center ml-1 text-[10px] text-amber-600 hover:text-amber-800 cursor-pointer"
              title={suggestionText}
            >
              💡
            </button>
          )}
          {hasSuggestion && expandedSuggestions.has(i) && (
            <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
              {suggestionText}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <div>
      {/* Interactive stat toggles */}
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 mb-3 py-3 pr-3">
        <button
          onClick={() => setShowHigh(v => !v)}
          className={`px-2.5 py-1.5 text-sm rounded-lg border transition-all cursor-pointer ${showHigh ? 'bg-emerald-100 text-emerald-800 border-emerald-400 font-semibold shadow-sm' : 'bg-white text-emerald-700 border-slate-200 hover:border-emerald-300 hover:bg-emerald-50 font-medium'}`}
        >
          {highPct}% likely cited
        </button>
        <span className="text-slate-300 text-sm">·</span>
        <button
          onClick={() => setShowMedium(v => !v)}
          className={`px-2.5 py-1.5 text-sm rounded-lg border transition-all cursor-pointer ${showMedium ? 'bg-amber-100 text-amber-800 border-amber-400 font-semibold shadow-sm' : 'bg-white text-amber-700 border-slate-200 hover:border-amber-300 hover:bg-amber-50 font-medium'}`}
        >
          {mediumPct}% maybe cited
        </button>
        <span className="text-slate-300 text-sm">·</span>
        <button
          onClick={() => setShowLow(v => !v)}
          className={`px-2.5 py-1.5 text-sm rounded-lg border transition-all cursor-pointer ${showLow ? 'bg-red-100 text-red-800 border-red-400 font-semibold shadow-sm' : 'bg-white text-red-600 border-slate-200 hover:border-red-300 hover:bg-red-50 font-medium'}`}
        >
          {lowPct}% ignored
        </button>
        <span className="text-slate-300 text-sm">·</span>
        <button
          onClick={() => setShowEntities(v => !v)}
          className={`px-2.5 py-1.5 text-sm rounded-lg border transition-all cursor-pointer ${showEntities ? 'bg-blue-100 text-blue-800 border-blue-400 font-semibold shadow-sm' : 'bg-white text-blue-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50 font-medium'}`}
        >
          {totalEntities} {totalEntities === 1 ? 'detail' : 'details'}
        </button>
        <span className="text-slate-300 text-sm">·</span>
        <button
          onClick={() => setShowFillers(v => !v)}
          className={`px-2.5 py-1.5 text-sm rounded-lg border transition-all cursor-pointer ${showFillers ? 'bg-orange-100 text-orange-800 border-orange-400 font-semibold shadow-sm' : 'bg-white text-orange-600 border-slate-200 hover:border-orange-300 hover:bg-orange-50 font-medium'}`}
        >
          {totalFillers} fluff
        </button>
        {redundantTexts.size > 0 && (
          <>
            <span className="text-slate-300 text-sm">·</span>
            <button
              onClick={() => setShowRedundancy(v => !v)}
              className={`px-2.5 py-1.5 text-sm rounded-lg border transition-all cursor-pointer ${showRedundancy ? 'bg-orange-100 text-orange-800 border-orange-400 font-semibold shadow-sm' : 'bg-white text-orange-600 border-slate-200 hover:border-orange-300 hover:bg-orange-50 font-medium'}`}
            >
              🔁 {redundantTexts.size / 2} redundant
            </button>
          </>
        )}
      </div>

      {/* Content */}
      <div className="relative bg-slate-50 border rounded-lg h-96 overflow-y-auto p-4 space-y-1">
        {markdown && (
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(markdown);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch (err) {
                console.error('Failed to copy:', err);
              }
            }}
            className="absolute top-2 right-2 z-10 p-1.5 rounded-md bg-white/80 border border-slate-200 text-slate-400 hover:text-slate-600 hover:bg-white transition-colors"
            title="Copy markdown"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
          </button>
        )}
        {hasStructuredData ? renderFromStructuredData() : renderFlatSentences()}
      </div>

      {/* Word count */}
      {rawStaticWordCount != null && extractedWordCount != null ? (
        <div className="mt-4 py-3 pr-3">
          {(() => {
            const pct = Math.min(100, Math.round((extractedWordCount / rawStaticWordCount) * 100));
            return (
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
            );
          })()}
          <div className="flex items-center justify-between mt-1.5">
            <p className="text-xs text-slate-600">
              Total: {rawStaticWordCount.toLocaleString()} words <span className="text-slate-500">(includes headers, navigation, footer, everything)</span>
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
      ) : (wordCount != null || markdown) ? (
        <div className="mt-4 py-3 pr-3">
          <div className="flex items-center gap-3 text-sm text-slate-600">
            <div>
              <span className="font-medium">Main content:</span>{" "}
              <span className="text-emerald-600">{(wordCount ?? countWords(markdown || '')).toLocaleString()} words</span>
              <span className="text-slate-400 ml-1">(excluding navigation, footer, sidebars)</span>
            </div>
          </div>
        </div>
      ) : null}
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
  rawStaticWordCount,
  extractedWordCount,
}: ContentViewTabsProps) {
  // Determine if we have two distinct views
  const hasStaticMarkdown = !!readabilityStaticMarkdown && readabilityStaticMarkdown !== readabilityMarkdown;
  const showDualView = hasJsGap && hasStaticMarkdown;

  const sentences = sentenceDensityData ?? [];

  // Single view - always show heatmap
  if (!showDualView) {
    return (
      <HeatmapPane
        sentences={sentences}
        redundancyPairs={sentenceRedundancyPairs}
        markdown={readabilityMarkdown}
        wordCount={serverWordCount}
        rawStaticWordCount={rawStaticWordCount}
        extractedWordCount={extractedWordCount}
      />
    );
  }

  // Dual view - Fast Crawler vs Deep Crawler tabs, each with heatmap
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
          This is what Fast Crawlers see - they fetch raw HTML without executing JavaScript.{" "}
          <strong>{staticWc.toLocaleString()} words</strong> of main content visible.
        </div>
        <HeatmapPane
          sentences={sentences}
          redundancyPairs={sentenceRedundancyPairs}
          markdown={readabilityStaticMarkdown!}
          wordCount={staticWc}
          rawStaticWordCount={rawStaticWordCount}
          extractedWordCount={extractedWordCount}
        />
      </TabsContent>

      <TabsContent value="deep" className="mt-0">
        <div className="mb-4 p-3 bg-purple-50 border border-purple-200 rounded-lg text-sm text-purple-800">
          This is what Deep Crawlers see - they render JavaScript with a headless browser.{" "}
          <strong>{renderedWc.toLocaleString()} words</strong> of main content visible.
        </div>
        <HeatmapPane
          sentences={sentences}
          redundancyPairs={sentenceRedundancyPairs}
          markdown={readabilityMarkdown}
          wordCount={renderedWc}
          rawStaticWordCount={rawStaticWordCount}
          extractedWordCount={extractedWordCount}
        />
      </TabsContent>
    </Tabs>
  );
}
