import { describe, it, expect, vi } from 'vitest';

// Count parses: each compromise parse of a long page costs hundreds of
// milliseconds on the one shared server process.
vi.mock('compromise', async (importOriginal) => {
  const real = ((await importOriginal()) as { default: (...a: unknown[]) => unknown }).default;
  const counted = vi.fn((...args: unknown[]) => real(...args));
  return { default: Object.assign(counted, real) };
});

import nlp from 'compromise';
import { analyzeDensity } from '../services/densityService';

describe('analyzeDensity', () => {
  it('parses the text once, not once more for every sentence', async () => {
    vi.mocked(nlp).mockClear();
    await analyzeDensity(
      'GPTBot reads HTML. Perplexity cites 35% of pages. Acme shipped 3 fixes in 2025. It works.',
    );
    expect(vi.mocked(nlp)).toHaveBeenCalledTimes(1);
  });

  it('reads a page with a contraction (compromise adds an empty "us" term)', async () => {
    await expect(
      analyzeDensity("Let's break down all of the options. Acme sells mattresses in Texas."),
    ).resolves.toBeDefined();
  });
});
