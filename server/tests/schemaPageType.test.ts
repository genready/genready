import { describe, it, expect, vi } from 'vitest';

const { performSemanticAnalysis } = vi.hoisted(() => ({ performSemanticAnalysis: vi.fn() }));
vi.mock('../services/ai', () => ({ aiService: { performSemanticAnalysis } }));

import {
  checkSchemaPageTypeMatch,
  getRequirementsForSchemaType,
} from '../services/googleRichResultRequirements';
import { detectPageType, PAGE_TYPES } from '../services/pageTypeDetection';

describe('schema type against page type', () => {
  it('accepts an FAQ block on a product page, as Google does', () => {
    expect(checkSchemaPageTypeMatch('FAQPage', 'Product').isMismatch).toBe(false);
  });

  it('accepts the Organization block on a LocalBusiness page, a kind of Organization', () => {
    expect(checkSchemaPageTypeMatch('Organization', 'LocalBusiness').isMatch).toBe(true);
  });

  it('still rejects an Article schema on a product page', () => {
    expect(checkSchemaPageTypeMatch('Article', 'Product').isMismatch).toBe(true);
  });

  it('treats a LocalBusiness subtype as a LocalBusiness', () => {
    expect(checkSchemaPageTypeMatch('ProfessionalService', 'LocalBusiness').isMatch).toBe(true);
    expect(checkSchemaPageTypeMatch('Restaurant', 'Article').isMismatch).toBe(true);
    expect(getRequirementsForSchemaType('TravelAgency')).toBe(
      getRequirementsForSchemaType('LocalBusiness'),
    );
  });

  it('asks only a food establishment for servesCuisine and menu', () => {
    const fields = (type: string) =>
      getRequirementsForSchemaType(type)!.recommendedFields.map((f) => f.field);
    for (const type of ['LocalBusiness', 'TravelAgency', 'ProfessionalService']) {
      expect(fields(type)).not.toContain('servesCuisine');
      expect(fields(type)).not.toContain('menu');
    }
    for (const type of ['Restaurant', 'CafeOrCoffeeShop', 'FoodEstablishment']) {
      expect(fields(type)).toEqual(expect.arrayContaining(['telephone', 'servesCuisine', 'menu']));
    }
  });
});

describe('the page type the model returns', () => {
  it('is used only when it is one of our page types', async () => {
    performSemanticAnalysis.mockResolvedValue('{"pageType": "Blog Post", "confidence": "high"}');
    const r = await detectPageType('<html><body><p>hi</p></body></html>', 'https://e.com/x');
    expect(PAGE_TYPES).toContain(r.likelyPageType);
    expect(typeof r.confidence).toBe('number');
  });
});

describe('a site-wide Organization or Person block', () => {
  const page = (...types: string[]) =>
    `<html><head>${types
      .map(
        (t) =>
          `<script type="application/ld+json">{"@context":"https://schema.org","@type":"${t}"}</script>`,
      )
      .join('')}</head><body><p>hi</p></body></html>`;

  it('does not hide the Product the page is about (saatva.com order)', async () => {
    const r = await detectPageType(
      page('Organization', 'Product', 'BreadcrumbList', 'FAQPage', 'Offer'),
      'https://e.com/mattresses/classic',
    );
    expect(r.likelyPageType).toBe('Product');
  });

  it('does not hide an Article whose author is a top-level Person', async () => {
    const r = await detectPageType(page('Organization', 'Person', 'Article'), 'https://e.com/post');
    expect(r.likelyPageType).toBe('Article');
  });

  it('gives way to a LocalBusiness on a location page', async () => {
    const r = await detectPageType(page('Organization', 'LocalBusiness'), 'https://e.com/sofia');
    expect(r.likelyPageType).toBe('LocalBusiness');
  });

  it.each([
    ['https://e.com/', 'ProfessionalService'],
    ['https://e.com/menu', 'Restaurant'],
  ])('gives way to a LocalBusiness subtype (%s, %s)', async (url, subtype) => {
    const r = await detectPageType(page('Organization', subtype), url);
    expect(r.likelyPageType).toBe('LocalBusiness');
  });

  it('does not give way to an FAQ section', async () => {
    const r = await detectPageType(page('Organization', 'FAQPage'), 'https://e.com/services');
    expect(r.likelyPageType).toBe('Organization');
  });

  it.each(['https://e.com/', 'https://e.com/en/'])(
    'gives way to a LocalBusiness on a home page (%s), its more specific type',
    async (url) => {
      const r = await detectPageType(page('Organization', 'LocalBusiness', 'FAQPage'), url);
      expect(r.likelyPageType).toBe('LocalBusiness');
    },
  );

  it.each(['https://e.com/', 'https://e.com/en/', 'https://e.com/pt-br'])(
    'still wins on a home page (%s), where SEO plugins add Article',
    async (url) => {
      const r = await detectPageType(page('Organization', 'Person', 'Article'), url);
      expect(r.likelyPageType).toBe('Organization');
    },
  );
});
