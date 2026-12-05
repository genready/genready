/**
 * Parser and conformance evaluator for llms.txt, per the v2 spec
 * published at https://llmstxt.org/ (August 2026).
 *
 * The spec defines a precise, parseable document shape, in this order:
 *   - an optional byte-order mark
 *   - an H1 with the project or site name (the only required section)
 *   - a blockquote holding a short summary
 *   - zero or more non-heading markdown sections of further detail
 *   - zero or more H2-delimited "file lists" of `- [name](url): notes` items
 *
 * Both call sites (site-level coverage and per-URL crawlability scoring) share
 * this module, so there is one definition of "conformant" in the codebase.
 * Everything here is pure: string in, plain object out.
 */

export interface LlmsTxtLink {
  name: string;
  url: string;
  /** The `: notes` suffix the spec allows after a link. */
  notes: string | null;
}

export interface LlmsTxtSection {
  name: string;
  links: LlmsTxtLink[];
  /** Lines inside the section that are not well-formed list links. */
  strayLines: string[];
}

export interface LlmsTxtDocument {
  /** H1 text. Null when the file has no H1 at all. */
  title: string | null;
  /** Blockquote summary, joined into a single line. */
  summary: string | null;
  /** Non-heading blocks between the summary and the first H2. */
  details: string[];
  sections: LlmsTxtSection[];
  /** Non-blank content appearing before the H1, which the spec disallows. */
  hasContentBeforeTitle: boolean;
  /** H3 or deeper headings, which the spec does not define. */
  hasHeadingsBelowH2: boolean;
}

export type LlmsTxtFindingCode =
  | 'missing-h1'
  | 'content-out-of-order'
  | 'missing-summary'
  | 'no-file-lists'
  | 'bare-urls-outside-lists'
  | 'links-missing-notes'
  | 'links-not-markdown'
  | 'headings-below-h2';

export interface LlmsTxtFinding {
  code: LlmsTxtFindingCode;
  severity: 'fail' | 'warn';
  message: string;
}

export interface LlmsTxtStructure {
  hasTitle: boolean;
  hasSummary: boolean;
  sectionCount: number;
  linkCount: number;
  linksWithNotes: number;
  /** Links pointing at a markdown version of a page (`.md` / `.markdown`). */
  markdownLinkCount: number;
}

/**
 * `malformed` — missing the required H1, or listing no files at all.
 * `conformant` — parses cleanly against the spec's document shape.
 * `exemplary`  — conformant, summarised, every link annotated, and links
 *                pointing at LLM-friendly markdown rather than HTML.
 */
export type LlmsTxtConformanceLevel = 'malformed' | 'conformant' | 'exemplary';

export interface LlmsTxtConformance {
  level: LlmsTxtConformanceLevel;
  findings: LlmsTxtFinding[];
  structure: LlmsTxtStructure;
}

const BOM = '﻿';
/**
 * Heading text for `# x` (level 1) or `## x` (level 2), trimmed, or null.
 * Not a regex: /^#\s+(.+?)\s*$/ backtracked quadratically on a long run of
 * spaces inside the line (audit run-3).
 */
function headingText(line: string, level: 1 | 2): string | null {
  const marker = level === 1 ? '#' : '##';
  if (!line.startsWith(marker) || !/\s/.test(line.charAt(level))) return null;
  const text = line.slice(level).trim();
  return text === '' ? null : text;
}
const DEEP_HEADING = /^#{3,}\s+/;
const BLOCKQUOTE = /^>\s?(.*)$/;
const FENCE = /^\s*(?:```|~~~)/;
const LIST_LINK = /^\s*[-*+]\s+\[([^\]]*)\]\(\s*([^)\s]+)\s*\)\s*(?::\s*(.*))?$/;
const HAS_URL = /https?:\/\//;
/** Below this share of markdown links, the file is not agent-optimised. */
const MARKDOWN_LINK_THRESHOLD = 0.5;

/** True when a link URL points at a markdown version of a page. */
export function isMarkdownUrl(url: string): boolean {
  // Works for absolute and relative URLs alike, so strip query/hash by hand
  // rather than going through `new URL`, which throws on relative forms.
  const path = url.split(/[?#]/)[0].toLowerCase();
  return path.endsWith('.md') || path.endsWith('.markdown');
}

/**
 * Parse llms.txt content into the spec's document shape.
 *
 * Never throws: any input produces a document, with whatever the file got
 * wrong showing up as null fields or stray lines for `evaluateConformance`.
 */
export function parseLlmsTxt(raw: string): LlmsTxtDocument {
  const text = raw.startsWith(BOM) ? raw.slice(1) : raw;
  const lines = text.split(/\r?\n/);

  let title: string | null = null;
  let summary: string | null = null;
  const details: string[] = [];
  const sections: LlmsTxtSection[] = [];
  let hasContentBeforeTitle = false;
  let hasHeadingsBelowH2 = false;

  let inFence = false;
  let current: LlmsTxtSection | null = null;
  let detailBlock: string[] = [];
  let summaryLines: string[] = [];

  const flushDetailBlock = () => {
    if (detailBlock.length > 0) {
      details.push(detailBlock.join('\n'));
      detailBlock = [];
    }
  };
  const flushSummary = () => {
    if (summaryLines.length > 0 && summary === null) {
      summary = summaryLines.join(' ').trim();
    }
    summaryLines = [];
  };

  for (const line of lines) {
    // Fenced blocks hold examples, not structure — the spec's own file
    // embeds a mock llms.txt in one.
    if (FENCE.test(line)) {
      inFence = !inFence;
      if (title !== null && !current) detailBlock.push(line);
      continue;
    }
    if (inFence) {
      if (title !== null && !current) detailBlock.push(line);
      continue;
    }

    const h1 = headingText(line, 1);
    if (h1 !== null && title === null) {
      title = h1;
      continue;
    }

    const h2 = headingText(line, 2);
    if (h2 !== null) {
      if (title === null) hasContentBeforeTitle = true;
      flushSummary();
      flushDetailBlock();
      current = { name: h2, links: [], strayLines: [] };
      sections.push(current);
      continue;
    }

    if (DEEP_HEADING.test(line)) {
      hasHeadingsBelowH2 = true;
      continue;
    }

    // A second H1 — structurally wrong wherever it appears.
    if (h1 !== null) {
      hasContentBeforeTitle = true;
      continue;
    }

    if (title === null) {
      if (line.trim() !== '') hasContentBeforeTitle = true;
      continue;
    }

    if (current) {
      const link = LIST_LINK.exec(line);
      if (link) {
        const notes = link[3]?.trim();
        current.links.push({
          name: link[1].trim(),
          url: link[2],
          notes: notes ? notes : null,
        });
      } else if (line.trim() !== '') {
        current.strayLines.push(line.trim());
      }
      continue;
    }

    // Between the H1 and the first H2: blockquote summary, then prose details.
    const quote = BLOCKQUOTE.exec(line);
    if (quote) {
      if (summary === null) summaryLines.push(quote[1].trim());
      continue;
    }
    flushSummary();

    if (line.trim() === '') flushDetailBlock();
    else detailBlock.push(line);
  }

  flushSummary();
  flushDetailBlock();

  return { title, summary, details, sections, hasContentBeforeTitle, hasHeadingsBelowH2 };
}

/** Measure a parsed document against the spec and its authoring guidelines. */
export function evaluateConformance(doc: LlmsTxtDocument): LlmsTxtConformance {
  const links = doc.sections.flatMap((s) => s.links);
  const linksWithNotes = links.filter((l) => l.notes !== null).length;
  const markdownLinkCount = links.filter((l) => isMarkdownUrl(l.url)).length;

  const structure: LlmsTxtStructure = {
    hasTitle: doc.title !== null,
    hasSummary: doc.summary !== null && doc.summary !== '',
    sectionCount: doc.sections.length,
    linkCount: links.length,
    linksWithNotes,
    markdownLinkCount,
  };

  const findings: LlmsTxtFinding[] = [];

  if (!structure.hasTitle) {
    findings.push({
      code: 'missing-h1',
      severity: 'fail',
      message:
        'No H1 heading. The spec names the H1 carrying your project or site name as the only required section, so agents have nothing to identify the file by.',
    });
  }

  if (doc.hasContentBeforeTitle) {
    findings.push({
      code: 'content-out-of-order',
      severity: 'warn',
      message:
        'Content appears before the H1. The spec fixes the order: H1, then blockquote summary, then details, then H2 file lists.',
    });
  }

  if (!structure.hasSummary) {
    findings.push({
      code: 'missing-summary',
      severity: 'warn',
      message:
        'No blockquote summary under the title. This is where an agent picks up the context it needs to interpret the rest of the file.',
    });
  }

  if (structure.linkCount === 0) {
    findings.push({
      code: 'no-file-lists',
      severity: 'warn',
      message:
        'No H2 file lists. Without list entries of the form [name](url): notes under an H2 heading, there is nothing for an agent to follow.',
    });
  }

  const strayUrls = doc.sections.flatMap((s) => s.strayLines.filter((l) => HAS_URL.test(l)));
  if (strayUrls.length > 0) {
    const plural = strayUrls.length === 1 ? '' : 's';
    findings.push({
      code: 'bare-urls-outside-lists',
      severity: 'warn',
      message: `${strayUrls.length} URL${plural} inside your H2 sections are not markdown list links. The spec requires the [name](url) list form so parsers can read them.`,
    });
  }

  if (structure.linkCount > 0 && linksWithNotes < structure.linkCount) {
    const bare = structure.linkCount - linksWithNotes;
    findings.push({
      code: 'links-missing-notes',
      severity: 'warn',
      message: `${bare} of ${structure.linkCount} links carry no description. The spec's authoring guidance is to add brief, informative notes after a colon, so an agent can pick the right link without fetching each one.`,
    });
  }

  if (
    structure.linkCount > 0 &&
    markdownLinkCount / structure.linkCount < MARKDOWN_LINK_THRESHOLD
  ) {
    findings.push({
      code: 'links-not-markdown',
      severity: 'warn',
      message: `Only ${markdownLinkCount} of ${structure.linkCount} links point at a markdown version of a page. v2 expects llms.txt links to lead to LLM-friendly content, served at the same URL with .md appended or the extension replaced.`,
    });
  }

  if (doc.hasHeadingsBelowH2) {
    findings.push({
      code: 'headings-below-h2',
      severity: 'warn',
      message:
        'The file uses H3 or deeper headings. The spec defines only the H1 and H2 file-list sections, so parsers may skip anything nested below them.',
    });
  }

  return { level: resolveLevel(structure, findings), findings, structure };
}

function resolveLevel(
  structure: LlmsTxtStructure,
  findings: LlmsTxtFinding[],
): LlmsTxtConformanceLevel {
  if (findings.some((f) => f.severity === 'fail') || structure.linkCount === 0) {
    return 'malformed';
  }

  const allAnnotated = structure.linksWithNotes === structure.linkCount;
  const mostlyMarkdown =
    structure.markdownLinkCount / structure.linkCount >= MARKDOWN_LINK_THRESHOLD;

  if (structure.hasSummary && allAnnotated && mostlyMarkdown) return 'exemplary';
  return 'conformant';
}
