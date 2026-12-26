import { describe, it, expect } from 'vitest';
import { computeContentSignals } from '../workers/analysis/contentSignals';

describe('computeContentSignals — provenance', () => {
  const body = 'Body copy that runs long enough to look like a real paragraph of prose.';

  it('surfaces invisible character findings taken from the raw page HTML', async () => {
    // The zero width space sits in the HTML but not in the cleaned extracted
    // text, so this only passes if the scan reads the raw markup.
    const html = `<html><body><p>Body copy with a hidden\u200Bmark.</p></body></html>`;

    const signals = await computeContentSignals(body, html, 'https://example.com/');

    expect(signals.invisibleCharSignals.verdict).toBe('suspicious');
    expect(signals.invisibleCharSignals.characters[0].codePoint).toBe('U+200B');
  });

  it('reports a clean verdict for markup with no invisible characters', async () => {
    const html = `<html><body><p>${body}</p></body></html>`;

    const signals = await computeContentSignals(body, html, 'https://example.com/');

    expect(signals.invisibleCharSignals.verdict).toBe('none');
  });
});
