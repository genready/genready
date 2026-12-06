import { describe, it, expect, vi } from 'vitest';

// The trafilatura sidecar is down, so extraction falls back to Readability.
vi.mock('../../services/extractorService', () => ({
  extractContent: async () => ({ success: false, error: 'sidecar down' }),
}));

import { extractReadableContent } from './htmlProcessing';

describe('extractReadableContent fallback', () => {
  it('uses Readability on a normal page', async () => {
    const html = `<html><body><article><h1>Bikes</h1><p>${'Acme sells red bikes in Paris. '.repeat(20)}</p></article></body></html>`;
    const result = await extractReadableContent(html, 'https://example.test/');
    expect(result._extractionMethod).toBe('readability-emergency');
    expect(result.text).toContain('Acme sells red bikes');
  });

  it('skips Readability (JSDOM has no limits) on a page the bounded parser cut', async () => {
    // Each <i> makes the parser reopen every earlier one: n squared elements.
    const html = `${Array.from({ length: 20_000 }, (_, i) => `<div><i a=${i}></div>`).join('')}x`;
    const start = performance.now();
    const result = await extractReadableContent(html, 'https://example.test/');
    // Before the fix the worker crashed after 216 s. A CI runner took 8.1 s
    // on 2026-12-06, so the budget leaves room for a slow runner and still
    // catches the hang.
    expect(performance.now() - start).toBeLessThan(30_000);
    expect(result._extractionMethod).toBe('basic-fallback');
  }, 60_000);
});
