import { describe, it, expect } from 'vitest';
import { analyzeSchemaMarkup } from '../services/schemaService';

/**
 * Schema validity drives the JSON-LD submetric, which drops from 10 to 4 the
 * moment any detected schema carries an error. So "error" has to mean the
 * markup is actually wrong — not that it is written in one of the several
 * shapes the specification allows, and not that it omits something Google
 * lists as recommended.
 */

const withJsonLd = (json: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(json)}</script></head><body><h1>t</h1></body></html>`;

const analyse = async (json: unknown) => {
  const result = await analyzeSchemaMarkup('https://example.com/p', withJsonLd(json));
  return result.detailed_schemas[0];
};

const ARTICLE = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: 'Two reporters, one story',
  datePublished: '2026-01-15T08:00:00+02:00',
  author: { '@type': 'Person', name: 'Ann Lee' },
};

// ── Valid shapes must not be reported as errors ─────────────────────────────

describe('an author array is valid', () => {
  it('accepts multiple authors', async () => {
    // schema.org and Google's own Article documentation both show an array
    // for a co-authored piece. Rejecting it marked every one invalid.
    const s = await analyse({
      ...ARTICLE,
      author: [
        { '@type': 'Person', name: 'Ann Lee' },
        { '@type': 'Person', name: 'Bob Ray' },
      ],
    });
    expect(s.errors).toEqual([]);
    expect(s.valid).toBe(true);
  });

  it('still accepts a single author object', async () => {
    const s = await analyse(ARTICLE);
    expect(s.errors).toEqual([]);
    expect(s.valid).toBe(true);
  });

  it('still accepts an author string', async () => {
    const s = await analyse({ ...ARTICLE, author: 'Ann Lee' });
    expect(s.errors).toEqual([]);
  });

  it('accepts an author array on a Review', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Review',
      itemReviewed: { '@type': 'Thing', name: 'A widget' },
      reviewRating: { '@type': 'Rating', ratingValue: 5 },
      author: [
        { '@type': 'Person', name: 'Ann' },
        { '@type': 'Person', name: 'Bob' },
      ],
    });
    expect(s.errors).toEqual([]);
  });
});

describe('recommended properties are not validated as required', () => {
  it('does not error on an undated evergreen article', async () => {
    // Google lists datePublished under recommended properties for Article.
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'The Complete Guide to Widgets',
      author: { '@type': 'Person', name: 'Ann Lee' },
    });
    expect(s.errors).toEqual([]);
    expect(s.valid).toBe(true);
  });

  it('mentions the omission as a warning instead', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'The Complete Guide to Widgets',
      author: { '@type': 'Person', name: 'Ann Lee' },
    });
    expect(s.warnings.join(' ')).toMatch(/datePublished/i);
  });

  it('does not error on an unattributed article', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: 'Staff report',
      datePublished: '2026-01-15',
    });
    expect(s.errors).toEqual([]);
  });

  it('does not error on a star rating with no prose body', async () => {
    // reviewBody is not among Google's required Review properties.
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Review',
      itemReviewed: { '@type': 'Thing', name: 'A widget' },
      reviewRating: { '@type': 'Rating', ratingValue: 4 },
      author: { '@type': 'Person', name: 'Ann Lee' },
    });
    expect(s.errors).toEqual([]);
  });
});

describe('a property present but falsy still counts as present', () => {
  it('does not report a zero rating as missing', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Review',
      itemReviewed: { '@type': 'Thing', name: 'A widget' },
      reviewRating: { '@type': 'Rating', ratingValue: 0 },
      author: { '@type': 'Person', name: 'Ann Lee' },
    });
    expect(s.errors.join(' ')).not.toMatch(/missing required property: reviewRating/i);
  });
});

// ── Genuinely broken markup must still be caught ────────────────────────────

describe('real schema errors are still reported', () => {
  it('reports an Article with no headline', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Article',
      author: { '@type': 'Person', name: 'Ann Lee' },
    });
    expect(s.errors.join(' ')).toMatch(/headline/i);
    expect(s.valid).toBe(false);
  });

  it('reports a Review with nothing reviewed', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Review',
      reviewRating: { '@type': 'Rating', ratingValue: 4 },
      author: { '@type': 'Person', name: 'Ann' },
    });
    expect(s.errors.join(' ')).toMatch(/itemReviewed/i);
  });

  it('reports a Review with no rating', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Review',
      itemReviewed: { '@type': 'Thing', name: 'A widget' },
      author: { '@type': 'Person', name: 'Ann' },
    });
    expect(s.errors.join(' ')).toMatch(/reviewRating/i);
  });

  it('reports a non-ISO date', async () => {
    const s = await analyse({ ...ARTICLE, dateModified: '15/01/2026' });
    expect(s.errors.join(' ')).toMatch(/date format/i);
  });

  it('reports a headline that is not a string', async () => {
    const s = await analyse({ ...ARTICLE, headline: { text: 'nope' } });
    expect(s.errors.join(' ')).toMatch(/headline/i);
  });

  it('reports a Product with no name', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'Product',
      description: 'A widget',
    });
    expect(s.errors.join(' ')).toMatch(/name/i);
  });

  it('reports a FAQPage with no questions', async () => {
    const s = await analyse({ '@context': 'https://schema.org', '@type': 'FAQPage' });
    expect(s.errors.join(' ')).toMatch(/mainEntity/i);
  });
});

// ── Microdata and RDFa: nested items are objects, links are URLs ────────────

const analyseHtml = async (body: string) =>
  analyzeSchemaMarkup('https://example.com/p', `<html><body>${body}</body></html>`);

describe('microdata is read the way the spec defines it', () => {
  const PRODUCT = `<div itemscope itemtype="https://schema.org/Product">
    <span itemprop="name">Mug</span>
    <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
      <span itemprop="price">9</span><meta itemprop="priceCurrency" content="USD">
    </div>
    <a itemprop="url" href="https://example.com/mug">View the mug</a>
  </div>`;

  it('does not report a nested Offer as a string', async () => {
    const r = await analyseHtml(PRODUCT);
    expect(r.schema_errors).toEqual([]);
  });

  it('lists only the top-level item, not the nested Offer', async () => {
    const r = await analyseHtml(PRODUCT);
    expect(r.detailed_schemas.map((s) => s.type)).toEqual(['Product']);
  });

  it('keeps nested properties out of the parent item', async () => {
    const r = await analyseHtml(PRODUCT);
    expect(r.detailed_schemas[0].properties).not.toContain('price');
  });

  it('reads a link property from href, not from the link text', async () => {
    const r = await analyseHtml(`<div itemscope itemtype="https://schema.org/WebPage">
      <span itemprop="name">Pricing</span><a itemprop="url" href="https://example.com/pricing">See prices</a>
    </div>`);
    expect(r.schema_errors).toEqual([]);
  });

  it('does not report a nested RDFa review rating as a string', async () => {
    const r = await analyseHtml(`<div vocab="https://schema.org/" typeof="Review">
      <div property="itemReviewed" typeof="Product"><span property="name">Mug</span></div>
      <div property="reviewRating" typeof="Rating"><span property="ratingValue">5</span></div>
      <span property="author">Ann Lee</span>
    </div>`);
    expect(r.schema_errors).toEqual([]);
    expect(r.detailed_schemas.map((s) => s.type)).toEqual(['Review']);
  });

  it('still reports a microdata Product with no name', async () => {
    const r = await analyseHtml(
      `<div itemscope itemtype="https://schema.org/Product"><span itemprop="description">A mug</span></div>`,
    );
    expect(r.schema_errors.join(' ')).toMatch(/name/i);
  });
});

// ── JSON-LD shapes the specification allows ────────────────────────────────

describe('JSON-LD in every allowed shape', () => {
  it('accepts a relative url', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'P',
      url: '/pricing',
    });
    expect(s.errors).toEqual([]);
  });

  it('reads a @graph that holds one object, not an array', async () => {
    const r = await analyzeSchemaMarkup(
      'https://example.com/p',
      withJsonLd({
        '@context': 'https://schema.org',
        '@graph': { '@type': 'Organization', name: 'X' },
      }),
    );
    expect(r.schema_errors).toEqual([]);
    expect(r.schema_types_found).toEqual(['Organization']);
  });

  it('validates a full schema.org URL type against its rules', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': 'https://schema.org/Article',
    });
    expect(s.type).toBe('Article');
    expect(s.errors.join(' ')).toMatch(/headline/);
  });

  it('reads ["Organization", "LocalBusiness"] as the more specific LocalBusiness', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': ['Organization', 'LocalBusiness'],
      name: 'TKX Media',
    });
    expect(s.type).toBe('LocalBusiness');
  });

  it('reads ["Organization", "ProfessionalService"] as the LocalBusiness subtype', async () => {
    const s = await analyse({
      '@context': 'https://schema.org',
      '@type': ['Organization', 'ProfessionalService'],
      name: 'Agency',
    });
    expect(s.type).toBe('ProfessionalService');
  });
});
