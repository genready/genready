import { describe, it, expect } from 'vitest';
import { findPageDates } from '../workers/analysis/pageDates';

const page = (head: string) =>
  `<!doctype html><html><head>${head}</head><body><p>x</p></body></html>`;
const ld = (obj: unknown) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`;

describe('findPageDates', () => {
  it('reads dateModified and datePublished from JSON-LD, as Wikipedia declares them', () => {
    expect(
      findPageDates(
        page(
          ld({
            '@type': 'Article',
            datePublished: '2023-03-09T15:43:17Z',
            dateModified: '2026-10-01T07:21:56Z',
          }),
        ),
      ),
    ).toEqual({ published: '2023-03-09T15:43:17Z', modified: '2026-10-01T07:21:56Z' });
  });

  it('looks inside @graph and arrays', () => {
    const html = page(
      ld({
        '@context': 'https://schema.org',
        '@graph': [
          { '@type': 'WebSite' },
          { '@type': 'Recipe', dateModified: '2025-04-14T09:30:49+01:00' },
        ],
      }) + ld([{ '@type': 'BreadcrumbList' }]),
    );
    expect(findPageDates(html).modified).toBe('2025-04-14T09:30:49+01:00');
  });

  it('falls back to the article meta tags', () => {
    expect(
      findPageDates(
        page(
          '<meta property="article:published_time" content="2024-05-13T17:00:00Z"><meta property="article:modified_time" content="2024-05-14T09:00:00Z">',
        ),
      ),
    ).toEqual({ published: '2024-05-13T17:00:00Z', modified: '2024-05-14T09:00:00Z' });
  });

  it('ignores values that are not dates and broken JSON-LD', () => {
    const html = page(
      '<script type="application/ld+json">{oops</script>' + ld({ dateModified: 'yesterday' }),
    );
    expect(findPageDates(html)).toEqual({ published: null, modified: null });
  });
});
