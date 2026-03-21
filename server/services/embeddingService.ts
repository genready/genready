/**
 * Embedding Service — Vector Consensus metric via OpenRouter embeddings
 *
 * Measures semantic alignment between page title and body content.
 * Uses cosine similarity between title embedding and top-3 chunk embeddings.
 * Supports multiple embedding providers with automatic fallback.
 */

const EMBEDDING_MODELS = [
  'baai/bge-m3',
  'perplexity/pplx-embed-v1-0.6b',
  'qwen/qwen3-embedding-0.6b',
  'nvidia/llama-nemotron-embed-vl-1b-v2:free',
];

export interface VectorConsensusResult {
  score: number;           // 0-10
  chunkCount: number;
  topSimilarities: number[]; // top 3 raw cosine scores
  error?: string;
}

/**
 * Chunk plain body text into semantically coherent pieces:
 * 1. Split by double newline (\n\n) into paragraphs
 * 2. Merge tiny chunks (< 80 chars) with the next one
 * 3. If a chunk > 2000 chars, split by sentence boundary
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
    if (chunk.length <= 2000) {
      chunks.push(chunk);
    } else {
      // Split by sentence boundaries
      const sentences = chunk.split(/(?<=\. )|(?<=! )|(?<=\? )/);
      let sub = '';
      for (const sentence of sentences) {
        if ((sub + sentence).length > 2000 && sub) {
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
 * Calculate vector consensus score between page title and body text.
 * Embeds title + all chunks in ONE API call, then scores via cosine similarity.
 */
export async function calculateVectorConsensus(
  title: string,
  bodyText: string,
): Promise<VectorConsensusResult> {
  try {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return { score: 5, chunkCount: 0, topSimilarities: [], error: 'OPENROUTER_API_KEY not configured' };
    }

    const chunks = chunkText(bodyText);
    if (chunks.length === 0) {
      return { score: 5, chunkCount: 0, topSimilarities: [], error: 'No chunks extracted from body text' };
    }

    // Batch: title first, then all chunks
    const inputs = [title, ...chunks];

    // Overall 15s deadline across all provider attempts
    const overallController = new AbortController();
    const overallTimeout = setTimeout(() => overallController.abort(), 15000);

    let embeddings: number[][] | null = null;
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
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://genready.ai',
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
      return { score: 5, chunkCount: chunks.length, topSimilarities: [], error: `All embedding providers failed: ${lastError}` };
    }

    const titleVector = embeddings[0];
    const chunkVectors = embeddings.slice(1);

    // Compute cosine similarities between title and each chunk
    const similarities = chunkVectors.map(chunkVec => cosineSimilarity(titleVector, chunkVec));

    // Sort descending
    const sorted = [...similarities].sort((a, b) => b - a);

    // Average the top 3 (or all if fewer than 3)
    const topN = Math.min(3, sorted.length);
    const topSimilarities = sorted.slice(0, topN);
    const avgTopSimilarity = topSimilarities.reduce((sum, s) => sum + s, 0) / topN;

    // Score 0-10
    const score = Math.max(0, Math.min(10, avgTopSimilarity * 10));

    return {
      score,
      chunkCount: chunks.length,
      topSimilarities,
    };
  } catch (err: any) {
    return {
      score: 5,
      chunkCount: 0,
      topSimilarities: [],
      error: err?.message || 'Unknown error in calculateVectorConsensus',
    };
  }
}
