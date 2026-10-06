import { describe, it, expect, vi } from 'vitest';

vi.mock('../services/ai', () => ({ aiService: {} }));
import { preferDeclaredMainType } from '../services/pageTypeDetection';

describe('preferDeclaredMainType', () => {
  it('turns VideoObject into Recipe when the page declares a recipe with a video', () => {
    const out = preferDeclaredMainType(
      { likelyPageType: 'VideoObject' as const, reasoning: 'embedded player' },
      ['VideoObject', 'Recipe', 'BreadcrumbList'],
    );
    expect(out.likelyPageType).toBe('Recipe');
    expect(out.reasoning).toContain('declares Recipe');
  });

  it('fills an Unknown detection from the declared type', () => {
    expect(
      preferDeclaredMainType({ likelyPageType: 'Unknown' as const }, ['Product']).likelyPageType,
    ).toBe('Product');
  });

  it('leaves a homepage alone even when it lists articles', () => {
    expect(
      preferDeclaredMainType({ likelyPageType: 'HomePage' as const }, ['NewsArticle'])
        .likelyPageType,
    ).toBe('HomePage');
  });

  it('leaves a video page with no other declared type as a video', () => {
    expect(
      preferDeclaredMainType({ likelyPageType: 'VideoObject' as const }, ['VideoObject'])
        .likelyPageType,
    ).toBe('VideoObject');
  });
});
