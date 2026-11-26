import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { JsonLd } from './json-ld';

describe('JsonLd', () => {
  it('keeps a value holding </script> inside the tag', () => {
    const headline = 'Why </script><script>alert(1)</script> matters';
    const html = renderToString(<JsonLd data={{ headline }} />);
    expect(html.match(/<\/script>/gi)).toHaveLength(1);
    const json = html.replace(/^<script[^>]*>|<\/script>$/g, '');
    expect(JSON.parse(json).headline).toBe(headline);
  });
});
