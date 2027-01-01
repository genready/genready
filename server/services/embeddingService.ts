/**
 * Embedding Service — Vector embeddings via OpenRouter
 *
 * Provides:
 * 1. Vector Consensus — semantic alignment between page title and body content
 * 2. Sentence Redundancy — detects repetitive adjacent sentences
 *
 * Uses cosine similarity on embeddings from multiple providers with automatic fallback.
 */
import { ownAddress } from '../utils/ownAddress';

/**
 * Fallback order. The first entry is the model the cohesion curve below was
 * calibrated against; see CALIBRATED_EMBEDDING_MODEL.
 */
const EMBEDDING_MODELS = [
  'baai/bge-m3',
  'perplexity/pplx-embed-v1-0.6b',
  'qwen/qwen3-embedding-0.6b',
  'nvidia/llama-nemotron-embed-vl-1b-v2:free',
];

/**
 * The model `cohesionScore` and DRIFT_THRESHOLD are tuned for.
 *
 * Cosine similarity is not comparable across embedding models: the same title
 * and paragraph sit at a different number under each one, and these four have
 * materially different distributions for a short anchor against a long
 * passage. Scoring whichever provider happened to answer against a single
 * fixed curve meant the same page could score differently between runs.
 *
 * So a fallback model still produces a reading, but not a *score*: the result
 * carries `calibrated: false` and a null score, which `calcSemanticCohesion`
 * already reads as "unavailable" and excludes from the content score,
 * redistributing the weight across the metrics that are available. Withholding
 * the number is the honest option, and the machinery for it already exists.
 */
export const CALIBRATED_EMBEDDING_MODEL = EMBEDDING_MODELS[0];

export interface VectorConsensusResult {
  score: number | null; // 0-10, null if unavailable or uncalibrated
  chunkCount: number;
  topSimilarities: number[]; // top 3 raw cosine scores
  median?: number;
  driftingChunks?: { text: string; similarity: number }[];
  error?: string;
  /** Which embedding model produced the vectors, so a surprising score is traceable. */
  model?: string;
  /** False when a fallback model answered; the score is then withheld. */
  calibrated?: boolean;
}

/**
 * The longest text for one embedding, in characters. bge-m3 refuses the whole
 * request when one text has more than 8192 tokens.
 */
const MAX_CHUNK_CHARS = 2000;

/** Splits a text that is too long: between two words if possible, else at the limit. */
function splitLongText(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHUNK_CHARS) {
    const space = rest.lastIndexOf(' ', MAX_CHUNK_CHARS - 1);
    const end = space > 0 ? space + 1 : MAX_CHUNK_CHARS;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return [...parts, rest];
}

/**
 * Chunk plain body text into semantically coherent pieces:
 * 1. Split by double newline (\n\n) into paragraphs
 * 2. Merge tiny chunks (< 80 chars) with the next one
 * 3. If a chunk > 2000 chars, split by sentence boundary, and a longer sentence between words
 * 4. Take up to 20 chunks maximum
 */
function chunkText(bodyText: string): string[] {
  // Step 1: Split by double newline
  const rawParagraphs = bodyText.split(/\n\n+/);

  // Step 2: Merge tiny chunks (< 80 chars) with the next one
  const merged: string[] = [];
  let buffer = '';
  for (const para of rawParagraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (buffer) {
      buffer = buffer + ' ' + trimmed;
    } else {
      buffer = trimmed;
    }
    // If buffer is now >= 80 chars, flush it
    if (buffer.length >= 80) {
      merged.push(buffer);
      buffer = '';
    }
  }
  if (buffer) merged.push(buffer);

  // Step 3: Split chunks > 2000 chars by sentence boundary
  const chunks: string[] = [];
  for (const chunk of merged) {
    if (chunk.length <= MAX_CHUNK_CHARS) {
      chunks.push(chunk);
    } else {
      // Split by sentence boundaries
      const sentences = chunk.split(/(?<=\. )|(?<=! )|(?<=\? )/).flatMap(splitLongText);
      let sub = '';
      for (const sentence of sentences) {
        if ((sub + sentence).length > MAX_CHUNK_CHARS && sub) {
          chunks.push(sub.trim());
          sub = sentence;
        } else {
          sub += sentence;
        }
      }
      if (sub.trim()) chunks.push(sub.trim());
    }
  }

  // Step 4: Take up to 20 chunks
  return chunks.slice(0, 20);
}

/**
 * Compute cosine similarity between two vectors.
 */
function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

/**
 * Shared embedding fetch logic with provider fallback.
 * 15s overall deadline, 5s per provider, tries each model in EMBEDDING_MODELS order.
 * Returns array of embedding vectors or null on total failure.
 */
async function fetchEmbeddings(
  inputs: string[],
): Promise<{ embeddings: number[][] | null; model: string | null; error: string }> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return { embeddings: null, model: null, error: 'OPENROUTER_API_KEY not configured' };
  }

  const overallController = new AbortController();
  const overallTimeout = setTimeout(() => overallController.abort(), 15000);

  let embeddings: number[][] | null = null;
  let respondingModel: string | null = null;
  let lastError = '';

  try {
    for (const model of EMBEDDING_MODELS) {
      if (overallController.signal.aborted) break;

      try {
        const perProviderController = new AbortController();
        const perProviderTimeout = setTimeout(() => perProviderController.abort(), 5000);

        // Abort per-provider if overall deadline fires
        const onOverallAbort = () => perProviderController.abort();
        overallController.signal.addEventListener('abort', onOverallAbort, { once: true });

        let response: Response;
        try {
          response = await fetch('https://openrouter.ai/api/v1/embeddings', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              'HTTP-Referer': ownAddress(),
              'X-Title': 'GenReady',
            },
            body: JSON.stringify({ model, input: inputs }),
            signal: perProviderController.signal,
          });
        } finally {
          clearTimeout(perProviderTimeout);
          overallController.signal.removeEventListener('abort', onOverallAbort);
        }

        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          lastError = `${model}: ${response.status} ${errText.slice(0, 100)}`;
          console.warn(`[embedding] ${lastError} — trying next provider`);
          continue;
        }

        const data = await response.json();
        embeddings = data.data?.map((item: any) => item.embedding);

        if (!embeddings || embeddings.length < 2) {
          lastError = `${model}: insufficient embeddings returned`;
          console.warn(`[embedding] ${lastError} — trying next provider`);
          embeddings = null;
          continue;
        }

        respondingModel = model;
        console.log(`[embedding] Provider ${model} succeeded`);
        break;
      } catch (err: any) {
        lastError = `${model}: ${err?.message || 'unknown error'}`;
        console.warn(`[embedding] ${lastError} — trying next provider`);
        continue;
      }
    }
  } finally {
    clearTimeout(overallTimeout);
  }

  if (!embeddings) {
    console.warn(`[embedding] All providers failed. Last error: ${lastError}`);
    return { embeddings: null, model: null, error: `All embedding providers failed: ${lastError}` };
  }

  return { embeddings, model: respondingModel, error: '' };
}

/**
 * Calibrated scoring curve for semantic cohesion.
 * Cosine similarity on same-page text naturally sits 0.5-0.7,
 * so raw similarity * 10 over-rewards mediocre alignment.
 */
function cohesionScore(median: number): number {
  const curve: [number, number][] = [
    [0.0, 0],
    [0.3, 1],
    [0.5, 3],
    [0.6, 5],
    [0.7, 7],
    [0.8, 9],
    [0.9, 10],
  ];
  if (median <= curve[0][0]) return curve[0][1];
  if (median >= curve[curve.length - 1][0]) return curve[curve.length - 1][1];
  for (let i = 0; i < curve.length - 1; i++) {
    const [x0, y0] = curve[i];
    const [x1, y1] = curve[i + 1];
    if (median >= x0 && median <= x1) {
      const t = (median - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return curve[curve.length - 1][1];
}

/**
 * Calculate vector consensus score between page title/H1 and body text.
 * Embeds anchor + all chunks in ONE API call, then scores via cosine similarity.
 */
export async function calculateVectorConsensus(
  title: string,
  h1: string,
  bodyText: string,
): Promise<VectorConsensusResult> {
  try {
    // Build anchor text from title + H1
    let anchor: string;
    if (title && h1 && title.toLowerCase() !== h1.toLowerCase()) {
      anchor = `${title}. ${h1}`;
    } else if (title) {
      anchor = title;
    } else if (h1) {
      anchor = h1;
    } else {
      return { score: null, chunkCount: 0, topSimilarities: [], error: 'No title or H1 available' };
    }

    const chunks = chunkText(bodyText);
    if (chunks.length === 0) {
      return {
        score: null,
        chunkCount: 0,
        topSimilarities: [],
        error: 'No chunks extracted from body text',
      };
    }

    // Batch: anchor first, then all chunks
    const inputs = [anchor.slice(0, MAX_CHUNK_CHARS), ...chunks];

    const { embeddings, model, error } = await fetchEmbeddings(inputs);
    if (!embeddings) {
      return { score: null, chunkCount: chunks.length, topSimilarities: [], error };
    }

    const anchorVector = embeddings[0];
    const chunkVectors = embeddings.slice(1);

    // Compute cosine similarities between anchor and each chunk
    const similarities = chunkVectors.map((chunkVec) => cosineSimilarity(anchorVector, chunkVec));

    // Sort ascending for median calculation
    const sorted = [...similarities].sort((a, b) => a - b);

    // Median
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

    // Per-section drift detection
    const DRIFT_THRESHOLD = 0.5;
    const driftingChunks = chunks
      .map((chunk, i) => ({
        text: chunk.slice(0, 150),
        similarity: similarities[i],
      }))
      .filter((c) => c.similarity < DRIFT_THRESHOLD);

    // The curve and the drift threshold below are absolute cosine values, and
    // cosine is model-specific. If a fallback answered, report what we saw but
    // withhold the score and the drift list rather than publish numbers read
    // off the wrong scale.
    const calibrated = model === CALIBRATED_EMBEDDING_MODEL;

    return {
      score: calibrated ? cohesionScore(median) : null,
      median,
      chunkCount: chunks.length,
      topSimilarities: sorted.slice(-3).reverse(), // keep top 3 for backward compat
      driftingChunks: calibrated ? driftingChunks.slice(0, 5) : [], // cap at 5 worst
      model: model ?? undefined,
      calibrated,
      error: calibrated
        ? undefined
        : `Scored by ${model}, which the cohesion curve is not calibrated for; score withheld.`,
    };
  } catch (err: any) {
    return {
      score: null,
      chunkCount: 0,
      topSimilarities: [],
      error: err?.message || 'Unknown error in calculateVectorConsensus',
    };
  }
}
