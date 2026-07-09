import { describe, it, expect } from 'vitest';
import { pdfExportFilename } from '../utils/pdfFilename';

describe('pdfExportFilename', () => {
  it('uses the report domain and creation date', () => {
    expect(
      pdfExportFilename('https://www.example.com/page', new Date('2026-07-06T10:00:00Z')),
    ).toBe('genready-report-www.example.com-2026-07-06.pdf');
  });

  it('accepts an ISO string createdAt', () => {
    expect(pdfExportFilename('https://hdrobots.com', '2026-07-01T23:59:59Z')).toBe(
      'genready-report-hdrobots.com-2026-07-01.pdf',
    );
  });

  it('sanitizes unsafe characters in the host', () => {
    expect(pdfExportFilename('https://xn--üexample.com', new Date('2026-07-06T00:00:00Z'))).toMatch(
      /^genready-report-[a-zA-Z0-9._-]+-2026-07-06\.pdf$/,
    );
  });

  it('falls back to "unknown" for invalid URLs', () => {
    expect(pdfExportFilename('not a url', new Date('2026-07-06T00:00:00Z'))).toBe(
      'genready-report-unknown-2026-07-06.pdf',
    );
  });

  it("falls back to today's date when createdAt is missing or invalid", () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(pdfExportFilename('https://example.com', null)).toBe(
      `genready-report-example.com-${today}.pdf`,
    );
    expect(pdfExportFilename('https://example.com', 'garbage')).toBe(
      `genready-report-example.com-${today}.pdf`,
    );
  });
});
