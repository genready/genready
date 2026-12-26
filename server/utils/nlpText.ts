import nlp from 'compromise';
import { giveTurn } from './eventLoopTurns';

/**
 * Most page text one NLP pass reads. compromise costs about matches x
 * document size: 30 KB of "one one one ..." took 10 s on the shared event
 * loop, and even plain prose costs about 15 ms per KB (security audit run-3
 * batch 2). 50 KB is about 8,000 words, more than nearly every page.
 */
export const MAX_NLP_TEXT = 50_000;
/** Chunk size: small enough that one chunk's cost stays in milliseconds. */
const CHUNK = 1_000;

const isSentenceEnd = (text: string, i: number) => {
  const c = text[i];
  if (c === '\n') return true;
  return (c === '.' || c === '!' || c === '?') && (i + 1 === text.length || /\s/.test(text[i + 1]));
};

/**
 * End of the chunk that starts at start: a sentence end, else a space, else
 * the hard cut. At the cap, a partial last sentence is dropped (returns start).
 */
function chunkEnd(text: string, start: number, limit: number): number {
  const hard = Math.min(start + CHUNK, limit);
  if (hard === text.length) return hard;
  const atCap = hard === limit;
  const floor = atCap ? start : start + CHUNK / 2;
  for (let i = hard - 1; i >= floor; i--) if (isSentenceEnd(text, i)) return i + 1;
  if (atCap) return start;
  const space = text.lastIndexOf(' ', hard - 1);
  return space > start ? space + 1 : hard;
}

/** The text, up to max characters, in chunks of about 1 KB, cut at sentence ends. */
function* textChunks(text: string, max: number): Generator<string> {
  const limit = Math.min(text.length, max);
  for (let start = 0; start < limit;) {
    const end = chunkEnd(text, start, limit);
    if (end === start) return;
    yield text.slice(start, end);
    start = end;
  }
}

/**
 * The text, up to max characters, as one compromise document per chunk of
 * about 1 KB, cut at sentence ends. Nouns, topics and numbers do not cross a
 * sentence, so the chunks give the same results as one document would.
 */
export function nlpChunks(text: string, max = MAX_NLP_TEXT): ReturnType<typeof nlp>[] {
  return Array.from(textChunks(text, max), (chunk) => nlp(chunk));
}

/** The documents of nlpChunks one by one: other work can run before each of them. */
export async function* nlpChunksInTurns(
  text: string,
  max = MAX_NLP_TEXT,
): AsyncGenerator<ReturnType<typeof nlp>> {
  for (const chunk of textChunks(text, max)) {
    await giveTurn();
    yield nlp(chunk);
  }
}
