/**
 * Markdown for agents: does the page send a markdown version to an AI agent?
 * `evaluateMarkdownResponse` is pure (one response in, a verdict out).
 * Spec: docs/superpowers/specs/2026-10-04-markdown-for-agents-design.md (5.1)
 */
import {
  MD_MIN_CHARS,
  MD_PREVIEW_CHARS,
  MD_PREVIEW_LINES,
  type MarkdownReason,
  type MarkdownWarning,
} from '@shared/agentReadiness';

export interface EvaluateInput {
  status: number;
  contentType: string | null;
  vary: string | null;
  body: string;
  htmlBytes: number | null;
  /** false for a .md link URL: a separate URL needs no Vary. */
  checkVary: boolean;
}

export interface Evaluation {
  pass: boolean;
  reason: MarkdownReason | null;
  warnings: MarkdownWarning[];
  markdownBytes: number | null;
  savingsPct: number | null;
  preview: string | null;
}

const HTML_START = /^<(!doctype|html|head|body)\b/i;

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

export function varyIncludesAccept(vary: string | null): boolean {
  if (!vary) return false;
  return vary
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .some((v) => v === 'accept' || v === '*');
}

function makePreview(body: string): string {
  return body.split('\n').slice(0, MD_PREVIEW_LINES).join('\n').slice(0, MD_PREVIEW_CHARS);
}

export function evaluateMarkdownResponse(input: EvaluateInput): Evaluation {
  const type = mediaType(input.contentType);
  const cleaned = input.body.replace(/^\ufeff/, '').trimStart();
  const isMarkdownTyped = type === 'text/markdown';
  const markdownBytes = isMarkdownTyped ? Buffer.byteLength(input.body) : null;
  const preview = isMarkdownTyped ? makePreview(cleaned) : null;

  const fail = (reason: MarkdownReason): Evaluation => ({
    pass: false,
    reason,
    warnings: [],
    markdownBytes,
    savingsPct: null,
    preview,
  });

  if (input.status < 200 || input.status > 299) return fail('http_error');
  if (type === 'text/html') return fail('html_returned');
  if (!isMarkdownTyped) return fail('wrong_content_type');
  if (HTML_START.test(cleaned)) return fail('html_labelled_markdown');
  if (cleaned.replace(/\s/g, '').length < MD_MIN_CHARS) return fail('empty_body');

  const savingsPct =
    input.htmlBytes && markdownBytes != null
      ? Math.round((1 - markdownBytes / input.htmlBytes) * 100)
      : null;
  const warnings: MarkdownWarning[] =
    input.checkVary && !varyIncludesAccept(input.vary) ? ['vary_missing'] : [];

  return { pass: true, reason: null, warnings, markdownBytes, savingsPct, preview };
}
