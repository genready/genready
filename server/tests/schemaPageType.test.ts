import { describe, it, expect, vi } from 'vitest';

const { performSemanticAnalysis } = vi.hoisted(() => ({ performSemanticAnalysis: vi.fn() }));
vi.mock('../services/ai', () => ({ aiService: { performSemanticAnalysis } }));

import { checkSchemaPageTypeMatch } from '../services/googleRichResultRequirements';
import { detectPageType, PAGE_TYPES } from '../services/pageTypeDetection';

describe('schema type against page type', () => {
  it('accepts an FAQ block on a product page, as Google does', () => {
    expect(checkSchemaPageTypeMatch('FAQPage', 'Product').isMismatch).toBe(false);
  });

  it('still rejects an Article schema on a product page', () => {
    expect(checkSchemaPageTypeMatch('Article', 'Product').isMismatch).toBe(true);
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
