/**
 * Extraction of the raw signals behind the Content Repetition metric:
 * vocabulary diversity (MATTR) and near-verbatim duplicate sentences.
 *
 * Deterministic and dependency-free — no embedding calls, so it runs on every
 * report at no API cost. Scoring of these signals lives in shared/contentRepetition.ts.
 */

import {
  MATTR_WINDOW,
  MIN_TOKENS_FOR_DIVERSITY,
  type DuplicateSignals,
  type UniquenessSignals,
} from '@shared/contentRepetition';

/** Sentences past this count are ignored, to bound the all-pairs comparison. */
const MAX_SENTENCES = 300;
/** Sentences shorter than this carry too little signal to compare. */
const MIN_SENTENCE_WORDS = 6;
/** Trigram Jaccard at or above this means the two sentences say the same thing in the same words. */
const DUPLICATE_SIMILARITY = 0.5;
const SHINGLE_SIZE = 3;

/** A word without the hyphens and apostrophes at its ends. A pattern for the end is slow inside a long run. */
function trimMarks(word: string): string {
  const isMark = (i: number) => word[i] === '-' || word[i] === "'";
  let start = 0;
  let end = word.length;
  while (start < end && isMark(start)) start++;
  while (end > start && isMark(end - 1)) end--;
  return word.slice(start, end);
}

/**
 * Split text into comparable word tokens: lowercased, punctuation stripped,
 * internal apostrophes and hyphens kept. The previous implementation split on
 * whitespace alone, so "AI," "(AI)" and "AI" counted as three distinct words
 * and inflated every unique-word count.
 */
const WORD = /[^\s!-&(-,.\/:-@[-`{-~\u00A1-\u00BF\u2010-\u2027\u2030-\u205E\u00D7\u00F7]+/g;

export function tokenizeWords(text: string): string[] {
  const plain = (text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
  return (plain.match(WORD) ?? []).map(trimMarks).filter((w) => w.length > 0);
}

/**
 * Moving-average type-token ratio: the mean share of unique words across every
 * sliding window of `window` tokens. Unlike a plain TTR this does not decay with
 * document length. Computed incrementally, so O(n).
 */
export function computeMattr(tokens: string[], window: number = MATTR_WINDOW): number | null {
  if (tokens.length < window) return null;

  const counts = new Map<string, number>();
  let types = 0;
  let sum = 0;
  let windows = 0;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const seen = counts.get(token) ?? 0;
    counts.set(token, seen + 1);
    if (seen === 0) types++;

    if (i >= window) {
      const outgoing = tokens[i - window];
      const remaining = counts.get(outgoing) ?? 0;
      if (remaining <= 1) {
        counts.delete(outgoing);
        types--;
      } else {
        counts.set(outgoing, remaining - 1);
      }
    }

    if (i >= window - 1) {
      sum += types / window;
      windows++;
    }
  }

  return windows > 0 ? sum / windows : null;
}

export function analyzeUniqueness(text: string): UniquenessSignals {
  const tokens = tokenizeWords(text);
  const totalTokens = tokens.length;
  if (totalTokens === 0) {
    return {
      ttr: 0,
      uniqueTokens: 0,
      totalTokens: 0,
      mattr: null,
      mattrWindow: MATTR_WINDOW,
      insufficientText: true,
    };
  }

  const uniqueTokens = new Set(tokens).size;
  const mattr = computeMattr(tokens, MATTR_WINDOW);

  return {
    ttr: Math.round((uniqueTokens / totalTokens) * 1000) / 1000,
    uniqueTokens,
    totalTokens,
    mattr: mattr == null ? null : Math.round(mattr * 1000) / 1000,
    mattrWindow: MATTR_WINDOW,
    insufficientText: totalTokens < MIN_TOKENS_FOR_DIVERSITY,
  };
}

function splitSentences(text: string): string[] {
  return (text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function shingles(tokens: string[], size: number): Set<string> {
  const set = new Set<string>();
  if (tokens.length < size) {
    set.add(tokens.join(' '));
    return set;
  }
  for (let i = 0; i + size <= tokens.length; i++) {
    set.add(tokens.slice(i, i + size).join(' '));
  }
  return set;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const item of Array.from(small)) if (large.has(item)) intersection++;
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/**
 * Find sentences repeated near-verbatim elsewhere on the page, using word-trigram
 * Jaccard similarity. Duplicates are grouped, and only the *excess* copies count:
 * three restatements of one point are two repeated sentences, not three.
 */
export function analyzeDuplicateSentences(text: string): DuplicateSignals {
  const sentences: { sentence: string; tokens: string[] }[] = [];
  for (const sentence of splitSentences(text)) {
    if (sentences.length === MAX_SENTENCES) break;
    const tokens = tokenizeWords(sentence);
    if (tokens.length >= MIN_SENTENCE_WORDS) sentences.push({ sentence, tokens });
  }

  if (sentences.length < 4) {
    return {
      duplicatePct: 0,
      totalSentences: sentences.length,
      duplicateSentences: 0,
      pairs: [],
      error: 'Not enough sentences for duplicate analysis',
    };
  }

  const fingerprints = sentences.map((s) => shingles(s.tokens, SHINGLE_SIZE));
  const parent = sentences.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const pairs: { sentenceA: string; sentenceB: string; similarity: number }[] = [];
  for (let i = 0; i < sentences.length - 1; i++) {
    for (let j = i + 1; j < sentences.length; j++) {
      const similarity = jaccard(fingerprints[i], fingerprints[j]);
      if (similarity >= DUPLICATE_SIMILARITY) {
        union(i, j);
        pairs.push({
          sentenceA: sentences[i].sentence,
          sentenceB: sentences[j].sentence,
          similarity: Math.round(similarity * 1000) / 1000,
        });
      }
    }
  }

  const groups = new Set(sentences.map((_, i) => find(i)));
  const duplicateSentences = sentences.length - groups.size;

  return {
    duplicatePct: Math.round((duplicateSentences / sentences.length) * 1000) / 10,
    totalSentences: sentences.length,
    duplicateSentences,
    pairs: pairs.sort((a, b) => b.similarity - a.similarity).slice(0, 5),
  };
}
