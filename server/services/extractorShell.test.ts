import { describe, it, expect } from 'vitest';
import { withDocumentShell } from './extractorService';

describe('withDocumentShell', () => {
  it('wraps body-less early-web HTML', () => {
    const html = '<TITLE>W3 News</TITLE>\n<H1>W3 News</H1>Text without a body tag.';
    expect(withDocumentShell(html)).toBe(`<html><body>${html}</body></html>`);
  });

  it('leaves a normal document alone', () => {
    const html = '<!doctype html><html><head></head><BODY class="x"><p>Hi</p></BODY></html>';
    expect(withDocumentShell(html)).toBe(html);
  });
});
