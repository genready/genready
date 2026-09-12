import { describe, it, expect } from 'vitest';
import { pdfExportFilename } from '../utils/pdfFilename';

describe('pdfExportFilename', () => {
  it('names GenReady exports after GenReady', () => {
    expect(pdfExportFilename('genready', 'https://example.com/a', '2026-09-12T10:00:00Z')).toBe(
      'genready-ai-readiness-example.com-2026-09-12.pdf',
    );
  });

  it('names white-label exports after the agency, never GenReady', () => {
    const name = pdfExportFilename('acme-digital', 'https://example.com/a', '2026-09-12T10:00:00Z');
    expect(name).toBe('acme-digital-ai-readiness-example.com-2026-09-12.pdf');
    expect(name.toLowerCase()).not.toContain('genready');
  });

  it('falls back to a safe hostname when the url will not parse', () => {
    expect(pdfExportFilename('genready', 'not a url', '2026-09-12T10:00:00Z')).toBe(
      'genready-ai-readiness-unknown-2026-09-12.pdf',
    );
  });

  it('falls back to today when createdAt is unparseable', () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(pdfExportFilename('genready', 'https://example.com', 'nonsense')).toBe(
      `genready-ai-readiness-example.com-${today}.pdf`,
    );
  });

  it('strips characters that would escape the filename', () => {
    const name = pdfExportFilename('genready', 'https://exa"mple.com', '2026-09-12T10:00:00Z');
    expect(name).not.toContain('"');
  });
});
