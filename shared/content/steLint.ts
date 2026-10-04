/**
 * A writer's aid for ASD-STE100 copy (spec section 6.1). It catches length,
 * banned words and glossary synonyms. It does not prove that text is STE: a
 * person still reads the final copy.
 */
const BANNED_WORDS = [
  'utilize',
  'leverage',
  'simply',
  'just',
  'seamless',
  'robust',
  'ensure',
  'verify',
  'roughly',
  'crucial',
];

/** Glossary synonyms (spec section 4), matched case-insensitively. */
const SYNONYMS = [
  'md file',
  'markdown variant',
  'markdown copy',
  'md negotiation',
  'alternate link',
  'markdown alternate',
  'mime header',
  'content header',
  'llm crawler',
];

const MAX_SENTENCES = 6;
const DEFAULT_MAX_WORDS = 25;

export function lintSte(text: string, opts: { maxWords?: number } = {}): string[] {
  const maxWords = opts.maxWords ?? DEFAULT_MAX_WORDS;
  const problems: string[] = [];
  // A code span is one technical name, so it counts as one word and its
  // punctuation must not split sentences.
  const plain = text.replace(/`[^`]*`/g, 'CODE').replace(/https?:\/\/\S+/g, 'URL');
  const sentences = plain
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length > MAX_SENTENCES) {
    problems.push(`${sentences.length} sentences (max ${MAX_SENTENCES}): "${text.slice(0, 60)}"`);
  }
  for (const s of sentences) {
    const words = s.split(/\s+/).filter(Boolean).length;
    if (words > maxWords) problems.push(`${words} words (max ${maxWords}): "${s}"`);
  }

  const lower = plain.toLowerCase();
  for (const word of BANNED_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) problems.push(`banned word "${word}": "${text}"`);
  }
  for (const synonym of SYNONYMS) {
    if (lower.includes(synonym)) problems.push(`glossary synonym "${synonym}": "${text}"`);
  }
  if (plain.includes('Markdown for Agents') && !plain.includes('Cloudflare')) {
    problems.push(
      `"Markdown for Agents" is a Cloudflare name; use "Markdown for agents": "${text}"`,
    );
  }
  return problems;
}
