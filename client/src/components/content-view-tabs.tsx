import { useState } from "react";
import DOMPurify from "dompurify";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Copy, Check, Zap, Search, BarChart3 } from "lucide-react";

interface SentenceDensityItem {
  text: string;
  density: number;
  class: 'high' | 'medium' | 'low';
  entities?: string[];
  fillerWords?: string[];
  suggestion?: string;
  claimScore?: number;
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
function HighlightedSentence({ text, entities, fillerWords }: {
  text: string;
  entities?: string[];
  fillerWords?: string[];
}) {
  if ((!entities || entities.length === 0) && (!fillerWords || fillerWords.length === 0)) {
    return <>{text}</>;
  }

  // Build a list of ranges to highlight
  type HighlightRange = { start: number; end: number; type: 'entity' | 'filler'; match: string };
  const ranges: HighlightRange[] = [];
  const lowerText = text.toLowerCase();

  // Find filler words first (they take priority for styling)
  if (fillerWords) {
    for (const filler of fillerWords) {
      const regex = new RegExp(`\\b${filler.replace(/\s+/g, '\\s+')}\\b`, 'gi');
      let match;
      while ((match = regex.exec(text)) !== null) {
        ranges.push({ start: match.index, end: match.index + match[0].length, type: 'filler', match: match[0] });
      }
    }
  }

  // Find entities
  if (entities) {
    for (const entity of entities) {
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
        <span key={`e-${i}`} className="bg-blue-100 text-blue-900 rounded px-0.5 text-[0.85em] font-medium">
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

/** Parse markdown into structural blocks for the heatmap */
interface MarkdownBlock {
  type: 'heading' | 'paragraph' | 'list-item' | 'blockquote';
  level?: number; // heading level (1-6)
  text: string;
  raw: string;
}

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.split('\n');
  const blocks: MarkdownBlock[] = [];
  let pendingParagraph = '';

  const flushParagraph = () => {
    if (pendingParagraph.trim()) {
      blocks.push({ type: 'paragraph', text: pendingParagraph.trim(), raw: pendingParagraph.trim() });
      pendingParagraph = '';
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      // Blank line = flush any pending paragraph
      flushParagraph();
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2], raw: trimmed });
      continue;
    }

    // List items (unordered and ordered)
    const listMatch = trimmed.match(/^(?:[-*]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      flushParagraph();
      blocks.push({ type: 'list-item', text: listMatch[1], raw: trimmed });
      continue;
    }

    // Blockquotes
    const quoteMatch = trimmed.match(/^>\s+(.+)$/);
    if (quoteMatch) {
      flushParagraph();
      blocks.push({ type: 'blockquote', text: quoteMatch[1], raw: trimmed });
      continue;
    }

    // Continuation line — append to pending paragraph
    pendingParagraph += (pendingParagraph ? ' ' : '') + trimmed;
  }

  flushParagraph();
  return blocks;
}

/** Match a markdown block's text to density sentences using fuzzy matching.
 *  usedIndices tracks which sentences have already been matched to prevent duplicates. */
function findSentencesForBlock(
  blockText: string,
  sentenceMap: Map<string, SentenceDensityItem>,
  allSentences: SentenceDensityItem[],
  usedIndices: Set<number>,
  usedTexts: Set<string>,
): SentenceDensityItem[] {
  // Try to split block text into sentences and match each
  const blockSentences = blockText.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 0);
  const matched: SentenceDensityItem[] = [];

  for (const bs of blockSentences) {
    const normalized = bs.trim();
    if (normalized.length < 10) continue; // skip tiny fragments

    // Direct match
    const direct = sentenceMap.get(normalized);
    if (direct) {
      const idx = allSentences.indexOf(direct);
      if (idx !== -1 && !usedIndices.has(idx) && !usedTexts.has(direct.text)) {
        usedIndices.add(idx);
        usedTexts.add(direct.text);
        matched.push(direct);
        continue;
      }
    }

    // Fuzzy: find best unused sentence with significant overlap
    let bestIdx = -1;
    let bestOverlap = 0;
    for (let i = 0; i < allSentences.length; i++) {
      if (usedIndices.has(i)) continue;
      const s = allSentences[i];
      if (usedTexts.has(s.text)) continue;
      // Require meaningful overlap — at least 60% of the shorter text must appear in the longer
      const shorter = s.text.length < normalized.length ? s.text : normalized;
      const longer = s.text.length < normalized.length ? normalized : s.text;
      if (shorter.length < 15) continue;
      if (longer.includes(shorter)) {
        const overlap = shorter.length / longer.length;
        if (overlap > bestOverlap && overlap >= 0.4) {
          bestOverlap = overlap;
          bestIdx = i;
        }
      }
    }
    if (bestIdx !== -1) {
      usedIndices.add(bestIdx);
      usedTexts.add(allSentences[bestIdx].text);
      matched.push(allSentences[bestIdx]);
    }
  }

  // If no individual sentences matched, try matching the whole block (unused only)
  if (matched.length === 0 && blockText.length >= 20) {
    for (let i = 0; i < allSentences.length; i++) {
      if (usedIndices.has(i)) continue;
      const s = allSentences[i];
      if (usedTexts.has(s.text)) continue;
      if (s.text.includes(blockText) || blockText.includes(s.text)) {
        const shorter = s.text.length < blockText.length ? s.text : blockText;
        const longer = s.text.length < blockText.length ? blockText : s.text;
        if (shorter.length / longer.length >= 0.4) {
          usedIndices.add(i);
          usedTexts.add(s.text);
          matched.push(s);
          break;
        }
      }
    }
  }

  return matched;
}

/** Per-section density summary bar */
function SectionSummary({ sentences }: { sentences: SentenceDensityItem[] }) {
  if (sentences.length === 0) return null;
  const high = sentences.filter(s => s.class === 'high').length;
  const med = sentences.filter(s => s.class === 'medium').length;
  const low = sentences.filter(s => s.class === 'low').length;
  const total = sentences.length;
  const highPct = Math.round((high / total) * 100);
  const medPct = Math.round((med / total) * 100);
  const lowPct = Math.round((low / total) * 100);

  return (
    <div className="flex items-center gap-2 ml-1 mb-2 mt-1">
      <div className="flex h-1.5 w-24 rounded-full overflow-hidden bg-slate-200">
        {highPct > 0 && <div className="bg-emerald-400" style={{ width: `${highPct}%` }} />}
        {medPct > 0 && <div className="bg-amber-400" style={{ width: `${medPct}%` }} />}
        {lowPct > 0 && <div className="bg-red-400" style={{ width: `${lowPct}%` }} />}
      </div>
      <span className="text-[10px] text-slate-500">{highPct}% high signal</span>
    </div>
  );
}

/** Renders the signal heatmap view */
function HeatmapPane({
  sentences,
  redundancyPairs,
  markdown,
}: {
  sentences: SentenceDensityItem[];
  redundancyPairs?: { sentenceA: string; sentenceB: string; similarity: number }[];
  markdown?: string;
}) {
  const [expandedSuggestions, setExpandedSuggestions] = useState<Set<number>>(new Set());
  const total = sentences.length;
  const highCount = sentences.filter(s => s.class === 'high').length;
  const mediumCount = sentences.filter(s => s.class === 'medium').length;
  const lowCount = sentences.filter(s => s.class === 'low').length;
  const highPct = total > 0 ? Math.round((highCount / total) * 100) : 0;
  const mediumPct = total > 0 ? Math.round((mediumCount / total) * 100) : 0;
  const lowPct = total > 0 ? Math.round((lowCount / total) * 100) : 0;

  const totalEntities = sentences.reduce((sum, s) => sum + (s.entities?.length || 0), 0);
  const totalFillers = sentences.reduce((sum, s) => sum + (s.fillerWords?.length || 0), 0);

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
    high: 'bg-emerald-50/70 border-l-2 border-emerald-400',
    medium: 'bg-amber-50/70 border-l-2 border-amber-400',
    low: 'bg-red-50/70 border-l-2 border-red-400',
  };

  const toggleSuggestion = (idx: number) => {
    setExpandedSuggestions(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  // Build sentence lookup map
  const sentenceMap = new Map<string, SentenceDensityItem>();
  for (const s of sentences) {
    sentenceMap.set(s.text.trim(), s);
  }

  // Try to render with markdown structure
  const useStructuredView = !!markdown && markdown.trim().length > 0;

  const renderSentenceInline = (sent: SentenceDensityItem, idx: number) => {
    const isRedundant = redundantTexts.has(sent.text);
    const hasSuggestion = sent.suggestion || (isRedundant);
    const suggestionText = isRedundant ? (sent.suggestion ? `${sent.suggestion}. Similar to nearby sentence.` : 'Similar to nearby sentence.') : sent.suggestion;

    return (
      <span
        key={idx}
        className={`inline px-1 py-0.5 rounded text-sm leading-relaxed ${classStyles[sent.class]} ${isRedundant ? 'outline outline-2 outline-dashed outline-orange-400' : ''} group/sent relative`}
      >
        {isRedundant && (
          <span className="inline text-[10px] bg-orange-100 text-orange-700 font-medium rounded px-1 py-0.5 mr-1">🔁</span>
        )}
        <HighlightedSentence text={sent.text} entities={sent.entities} fillerWords={sent.fillerWords} />
        <span className="invisible group-hover/sent:visible absolute -top-10 left-0 z-20 px-2.5 py-1.5 text-xs bg-slate-800 text-white rounded shadow-lg max-w-xs w-max break-words">
          {sent.class === 'high' ? 'High' : sent.class === 'medium' ? 'Medium' : 'Low'} signal · {sent.entities?.length ?? 0} {(sent.entities?.length ?? 0) === 1 ? 'entity' : 'entities'} · {sent.fillerWords?.length ?? 0} filler {(sent.fillerWords?.length ?? 0) === 1 ? 'word' : 'words'}
        </span>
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

  // Structured markdown view
  const renderStructuredContent = () => {
    if (!markdown) return null;
    const blocks = parseMarkdownBlocks(markdown);

    // Collect sections: a heading + all blocks until next heading of same/higher level
    type Section = { heading: MarkdownBlock; blocks: MarkdownBlock[]; sentences: SentenceDensityItem[] };
    const sections: Section[] = [];
    let currentSection: Section | null = null;

    // Global sentence index for suggestion toggling
    let globalIdx = 0;

    const elements: React.ReactNode[] = [];

    // Track which sentences have been used to prevent duplicates across blocks
    const usedIndices = new Set<number>();
    const usedTexts = new Set<string>();

    // Track sentences per heading-section for summaries
    let sectionSentences: SentenceDensityItem[] = [];
    let lastHeadingLevel = 0;

    for (let bi = 0; bi < blocks.length; bi++) {
      const block = blocks[bi];

      if (block.type === 'heading') {
        // Reset section sentence tracking
        sectionSentences = [];
        lastHeadingLevel = block.level || 0;

        const headingClasses: Record<number, string> = {
          1: 'text-2xl font-bold mb-3 mt-4 text-slate-900',
          2: 'text-xl font-semibold mb-2 mt-5 text-slate-900',
          3: 'text-lg font-medium mb-2 mt-4 text-slate-800',
          4: 'text-base font-medium mb-1.5 mt-3 text-slate-800',
          5: 'text-sm font-medium mb-1 mt-2 text-slate-700',
          6: 'text-sm font-medium mb-1 mt-2 text-slate-700',
        };
        const Tag = `h${block.level}` as keyof JSX.IntrinsicElements;
        elements.push(
          <Tag key={`h-${bi}`} className={headingClasses[block.level || 3]}>
            {block.text.replace(/\*\*(.+?)\*\*/g, '$1')}
          </Tag>
        );
        continue;
      }

      // Find matching sentences for this block
      const matchedSentences = findSentencesForBlock(block.text, sentenceMap, sentences, usedIndices, usedTexts);
      sectionSentences.push(...matchedSentences);

      if (block.type === 'list-item') {
        elements.push(
          <div key={`li-${bi}`} className="flex gap-2 rounded px-3 py-1 mb-0.5">
            <span className="text-slate-400 select-none">•</span>
            <span className="text-sm text-slate-800 leading-relaxed">
              {matchedSentences.length > 0
                ? matchedSentences.map((s) => renderSentenceInline(s, globalIdx++))
                : block.text}
            </span>
          </div>
        );
        continue;
      }

      if (block.type === 'blockquote') {
        elements.push(
          <div key={`bq-${bi}`} className="border-l-4 border-blue-200 pl-4 my-1 text-sm text-slate-600 italic">
            {matchedSentences.length > 0
              ? matchedSentences.map((s) => renderSentenceInline(s, globalIdx++))
              : block.text}
          </div>
        );
        continue;
      }

      // Paragraph
      if (matchedSentences.length > 0) {
        elements.push(
          <p key={`p-${bi}`} className="mb-2 text-sm text-slate-800 leading-relaxed">
            {matchedSentences.map((s, si) => (
              <span key={si}>
                {renderSentenceInline(s, globalIdx++)}
                {si < matchedSentences.length - 1 ? ' ' : ''}
              </span>
            ))}
          </p>
        );
      } else {
        elements.push(
          <p key={`p-${bi}`} className="mb-2 text-sm text-slate-500 leading-relaxed">
            {block.text}
          </p>
        );
      }
    }



    return elements;
  };

  // Flat fallback (when no markdown available)
  const renderFlatSentences = () => {
    return sentences.map((sent, i) => {
      const isRedundant = redundantTexts.has(sent.text);
      const hasSuggestion = sent.suggestion || isRedundant;
      const suggestionText = isRedundant ? (sent.suggestion ? `${sent.suggestion}. Similar to nearby sentence.` : 'Similar to nearby sentence.') : sent.suggestion;

      return (
        <div
          key={i}
          className={`px-3 py-1.5 rounded text-sm text-slate-800 leading-relaxed ${classStyles[sent.class]} ${isRedundant ? 'border-2 border-dashed !border-orange-400' : ''} group relative`}
        >
          {isRedundant && (
            <span className="inline-block text-[10px] bg-orange-100 text-orange-700 font-medium rounded px-1.5 py-0.5 mr-1.5 align-middle">🔁 Repetitive</span>
          )}
          <HighlightedSentence text={sent.text} entities={sent.entities} fillerWords={sent.fillerWords} />
          <span className="invisible group-hover:visible absolute -top-10 left-2 z-10 px-2.5 py-1.5 text-xs bg-slate-800 text-white rounded shadow-lg max-w-xs w-max break-words">
            {sent.class === 'high' ? 'High' : sent.class === 'medium' ? 'Medium' : 'Low'} signal · {sent.entities?.length ?? 0} {(sent.entities?.length ?? 0) === 1 ? 'entity' : 'entities'} · {sent.fillerWords?.length ?? 0} filler {(sent.fillerWords?.length ?? 0) === 1 ? 'word' : 'words'}
          </span>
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
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 mb-4 p-3 bg-slate-50 rounded-lg border border-slate-100">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Legend:</span>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-emerald-100 border border-emerald-400" />
          <span className="text-xs text-slate-600">High signal (≥0.25)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-amber-100 border border-amber-400" />
          <span className="text-xs text-slate-600">Medium signal (0.15–0.25)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-red-100 border border-red-400" />
          <span className="text-xs text-slate-600">Low signal (&lt;0.15)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm bg-blue-100 border border-blue-400" />
          <span className="text-xs text-slate-600">Entity</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-6 h-3 rounded-sm border-b-2 border-wavy border-orange-400 bg-white" />
          <span className="text-xs text-slate-600">Filler word</span>
        </div>
        {redundantTexts.size > 0 && (
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm border-2 border-dashed border-orange-400 bg-orange-50" />
            <span className="text-xs text-slate-600">🔁 Repetitive</span>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <span className="text-[10px]">💡</span>
          <span className="text-xs text-slate-600">Has suggestion</span>
        </div>
      </div>

      {/* Summary stats */}
      <div className="flex flex-wrap gap-3 mb-4 text-sm">
        <span className="text-emerald-700 font-medium">{highPct}% high signal</span>
        <span className="text-slate-300">·</span>
        <span className="text-amber-700 font-medium">{mediumPct}% medium</span>
        <span className="text-slate-300">·</span>
        <span className="text-red-600 font-medium">{lowPct}% low signal</span>
        {totalEntities > 0 && (
          <>
            <span className="text-slate-300">·</span>
            <span className="text-blue-700 font-medium">{totalEntities} entities</span>
          </>
        )}
        {totalFillers > 0 && (
          <>
            <span className="text-slate-300">·</span>
            <span className="text-orange-600 font-medium">{totalFillers} fillers</span>
          </>
        )}
      </div>

      {/* Content */}
      <div className="bg-slate-50 border rounded-lg h-96 overflow-y-auto p-4 space-y-1">
        {useStructuredView ? renderStructuredContent() : renderFlatSentences()}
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
            <HeatmapPane sentences={sentenceDensityData} redundancyPairs={sentenceRedundancyPairs} markdown={readabilityMarkdown} />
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
          <HeatmapPane sentences={sentenceDensityData} redundancyPairs={sentenceRedundancyPairs} markdown={readabilityMarkdown} />
        </TabsContent>
      )}
    </Tabs>
  );
}
