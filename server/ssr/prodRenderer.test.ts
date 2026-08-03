import { describe, it, expect } from 'vitest';
import { extractAssetTags } from './prodRenderer';

// A representative slice of what `vite build` actually emits into
// dist/public/index.html (verified against a real build): one hashed entry
// script and one hashed stylesheet, alongside an unrelated third-party
// <script> that also has a src attribute but no /assets/ path.
const BUILT_INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <script defer src="https://analytics.hdrobots.com/script.js" data-website-id="abc"></script>
    <script type="module" crossorigin src="/assets/index-DuP6Jboc.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-DT2YPEys.css">
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

describe('extractAssetTags', () => {
  it('keeps the built script tag closed', () => {
    // A regex that stops at the first `>` captures only the opening
    // `<script ...>` and drops the mandatory `</script>` that follows it in
    // the source. Left unclosed in the final document, the browser treats
    // everything after it - the rest of <head>, all of <body>, including the
    // actual rendered app markup - as inert script text up to the next
    // </script> it finds anywhere later in the page.
    const tags = extractAssetTags(BUILT_INDEX_HTML);
    expect(tags).toContain(
      '<script type="module" crossorigin src="/assets/index-DuP6Jboc.js"></script>',
    );
  });

  it('includes the built stylesheet link', () => {
    const tags = extractAssetTags(BUILT_INDEX_HTML);
    expect(tags).toContain('<link rel="stylesheet" crossorigin href="/assets/index-DT2YPEys.css">');
  });

  it('excludes unrelated third-party scripts', () => {
    const tags = extractAssetTags(BUILT_INDEX_HTML);
    expect(tags).not.toContain('analytics.hdrobots.com');
  });

  it('returns an empty string when there are no hashed asset tags', () => {
    expect(extractAssetTags('<html><head></head><body></body></html>')).toBe('');
  });
});
