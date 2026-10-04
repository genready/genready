/**
 * Types shared by the Markdown for agents check (server) and its report UI
 * (client). Spec: docs/superpowers/specs/2026-10-04-markdown-for-agents-design.md
 */

/** The header real AI agents send. The help article's curl uses the same value. */
export const MD_ACCEPT_HEADER = 'text/markdown, text/html;q=0.9, */*;q=0.8';
export const MD_MAX_BODY_BYTES = 2 * 1024 * 1024;
export const MD_MIN_CHARS = 50;
export const MD_PREVIEW_LINES = 15;
export const MD_PREVIEW_CHARS = 1500;

export type MarkdownSource = 'negotiation' | 'alternate';

export type MarkdownReason =
  | 'http_error'
  | 'html_returned'
  | 'wrong_content_type'
  | 'html_labelled_markdown'
  | 'empty_body'
  | 'alternate_broken'
  | 'timeout'
  | 'fetch_error'
  | 'unsafe_redirect';

export type MarkdownWarning = 'vary_missing';

export interface MarkdownForAgentsDetails {
  source: MarkdownSource | null;
  reason: MarkdownReason | null;
  negotiationReason?: MarkdownReason;
  alternateReason?: MarkdownReason;
  warnings: MarkdownWarning[];
  requestAccept: string;
  status: number | null;
  contentType: string | null;
  vary: string | null;
  alternateUrl: string | null;
  htmlBytes: number | null;
  markdownBytes: number | null;
  markdownBytesCapped: boolean;
  savingsPct: number | null;
  markdownTokens: number | null;
  originalTokens: number | null;
  preview: string | null;
}

/** Narrow an unknown `details` record (reports from before 2026-10 have none). */
export function asMarkdownDetails(details: unknown): MarkdownForAgentsDetails | null {
  if (!details || typeof details !== 'object') return null;
  const d = details as Partial<MarkdownForAgentsDetails>;
  return Array.isArray(d.warnings) && 'reason' in d ? (d as MarkdownForAgentsDetails) : null;
}
