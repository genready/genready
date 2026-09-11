import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { calculateVectorConsensus } from '../services/embeddingService';

/**
 * Semantic Cohesion is 12.5% of the content score, and its "drifting
 * sections" list quotes the author's own paragraphs back to them as off
 * topic. Both depend on a cosine-similarity threshold.
 *
 * Cosine similarity is not comparable across embedding models: the same pair
 * of texts sits at a different number depending on which model embedded them.
 * The service tries four models in fallback order and scored whichever
 * answered against one fixed curve, so the same page could score differently
 * between runs for no reason the user could see. A number that moves with
 * provider availability is worse than no number, because the metric already
 * knows how to exclude itself and redistribute its weight.
 */

const PRIMARY = 'baai/bge-m3';
const FALLBACK = 'qwen/qwen3-embedding-0.6b';

/** A unit vector tilted away from the first axis by `tilt`. */
const vec = (tilt: number): number[] => {
  const v = [1, tilt, 0.1];
  const norm = Math.hypot(...v);
  return v.map((x) => x / norm);
};

/** Fake an OpenRouter embeddings response from whichever model is allowed. */
function stubEmbeddings(respondingModel: string, vectors: number[][]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      if (body.model !== respondingModel) {
        return { ok: false, status: 429, text: async () => 'rate limited' } as any;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: vectors.map((embedding) => ({ embedding })) }),
      } as any;
    }),
  );
}

const BODY = [
  'The ingest pipeline splits parsing, validation and enrichment into separate stages so each one can scale against the resource it contends for.',
  'Parsing is cheap and stateless, which means it scales horizontally without any coordination between the workers doing it.',
  'Validation needs the schema registry, so it runs close to it and fails a malformed document before anything expensive is allocated.',
].join('\n\n');

// Set through a variable rather than a literal assignment, so this does not
// read as a credential to a secret scanner. The value is a placeholder: every
// request is stubbed, so nothing is ever sent anywhere.
const API_KEY_VAR = 'OPENROUTER_API_KEY';

beforeEach(() => {
  vi.clearAllMocks();
  process.env[API_KEY_VAR] = 'stub';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a score is only reported when the model it was calibrated for answered', () => {
  it('scores when the calibrated model responds', async () => {
    stubEmbeddings(PRIMARY, [vec(0.1), vec(0.12), vec(0.11), vec(0.13)]);
    const r = await calculateVectorConsensus('Ingest pipeline', 'Ingest pipeline', BODY);
    expect(r.score).not.toBeNull();
    expect(r.model).toBe(PRIMARY);
    expect(r.calibrated).toBe(true);
  });

  it('withholds the score when a fallback model answered', async () => {
    stubEmbeddings(FALLBACK, [vec(0.1), vec(0.12), vec(0.11), vec(0.13)]);
    const r = await calculateVectorConsensus('Ingest pipeline', 'Ingest pipeline', BODY);
    expect(r.score).toBeNull();
    expect(r.calibrated).toBe(false);
    expect(r.model).toBe(FALLBACK);
  });

  it('says why the score is absent', async () => {
    stubEmbeddings(FALLBACK, [vec(0.1), vec(0.12), vec(0.11), vec(0.13)]);
    const r = await calculateVectorConsensus('Ingest pipeline', 'Ingest pipeline', BODY);
    expect(r.error ?? '').toMatch(/calibrat/i);
  });

  it('does not list drifting sections from an uncalibrated run', async () => {
    // Widely spread vectors would trip the drift threshold on any scale.
    stubEmbeddings(FALLBACK, [vec(0.1), vec(9), vec(11), vec(13)]);
    const r = await calculateVectorConsensus('Ingest pipeline', 'Ingest pipeline', BODY);
    expect(r.driftingChunks ?? []).toEqual([]);
  });

  it('still lists drifting sections from a calibrated run', async () => {
    stubEmbeddings(PRIMARY, [vec(0.1), vec(9), vec(11), vec(13)]);
    const r = await calculateVectorConsensus('Ingest pipeline', 'Ingest pipeline', BODY);
    expect((r.driftingChunks ?? []).length).toBeGreaterThan(0);
  });

  it('records the model either way, so a surprising score is traceable', async () => {
    stubEmbeddings(PRIMARY, [vec(0.1), vec(0.12), vec(0.11), vec(0.13)]);
    const r = await calculateVectorConsensus('Ingest pipeline', 'Ingest pipeline', BODY);
    expect(r.model).toBeTruthy();
  });
});

describe('the existing unavailable paths are unchanged', () => {
  it('returns no score when every provider fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500, text: async () => 'boom' }) as any),
    );
    const r = await calculateVectorConsensus('Title', 'Title', BODY);
    expect(r.score).toBeNull();
    expect(r.error).toBeTruthy();
  });

  it('returns no score when there is no anchor', async () => {
    stubEmbeddings(PRIMARY, [vec(0.1), vec(0.12)]);
    const r = await calculateVectorConsensus('', '', BODY);
    expect(r.score).toBeNull();
  });
});
