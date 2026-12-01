/**
 * The demo page (client/public/demo/) is a made-up coffee shop with AI
 * readiness problems on purpose. The launch video scans it, so its problems
 * must stay: a later "fix" would quietly change what the video shows.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const DIR = path.resolve(__dirname, '../../client/public/demo');
const html = fs.readFileSync(path.join(DIR, 'quillfeather-coffee.html'), 'utf8');
const script = fs.readFileSync(path.join(DIR, 'quillfeather-coffee.js'), 'utf8');

/** Words of visible text in the raw HTML, the part a crawler without JavaScript reads. */
function rawWords(page: string): number {
  const body = page
    .replace(/<head>[\s\S]*?<\/head>/i, '')
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, ' ');
  return body.split(/\s+/).filter(Boolean).length;
}

describe('demo page', () => {
  it('says that the business is not real', () => {
    expect(html).toContain('not a real business');
  });

  it('keeps the main content out of the raw HTML', () => {
    expect(html).toContain('<main id="content"></main>');
    expect(html).toContain('src="/demo/quillfeather-coffee.js"');
    expect(rawWords(html)).toBeLessThan(60);
    // The script brings at least ten times the text of the raw HTML.
    expect(script.split(/\s+/).length).toBeGreaterThan(rawWords(html) * 10);
  });

  it('has no structured data and no meta description', () => {
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toMatch(/<meta[^>]+name="description"/i);
  });

  it('loads no inline script, which the production CSP blocks', () => {
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/i);
  });
});
