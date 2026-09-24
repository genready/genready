import { describe, it, expect, vi } from 'vitest';

// resolveBudget lives beside code that opens a database handle on import.
vi.mock('../db', () => ({ db: {}, pool: {} }));

import {
  planFlatCuration,
  planSectionCuration,
  urlPasses,
} from '../services/siteAnalysis/autoCurate';
import { resolveBudget } from '../services/siteAnalysis/applyAutoCuration';
import type { SectionSnapshot } from '@shared/sections';
import type { ClassifiedUrl } from '../services/siteAnalysisService';

function section(overrides: Partial<SectionSnapshot> & { signature: string }): SectionSnapshot {
  return {
    skeleton: '/*',
    label: overrides.signature,
    pageType: 'informational',
    totalPages: 10,
    sampleSize: 0,
    exampleUrls: [],
    ...overrides,
  } as SectionSnapshot;
}

function url(u: string, pageType: string): ClassifiedUrl {
  return { url: u, pageType } as ClassifiedUrl;
}

describe('urlPasses', () => {
  it('lets everything through when nothing is specified', () => {
    expect(urlPasses('https://example.com/anything', { mode: 'auto' })).toBe(true);
  });

  it('honours a wildcard include', () => {
    const config = { mode: 'auto' as const, include: ['https://example.com/blog/*'] };
    expect(urlPasses('https://example.com/blog/post', config)).toBe(true);
    expect(urlPasses('https://example.com/pricing', config)).toBe(false);
  });

  it('lets exclude win over include', () => {
    const config = {
      mode: 'auto' as const,
      include: ['https://example.com/*'],
      exclude: ['*/staging/*'],
    };
    expect(urlPasses('https://example.com/pricing', config)).toBe(true);
    expect(urlPasses('https://example.com/staging/page', config)).toBe(false);
  });

  it('treats a pattern as literal text, not as a regular expression', () => {
    // Without escaping, this would match anything.
    const config = { mode: 'auto' as const, include: ['.+'] };
    expect(urlPasses('https://example.com/', config)).toBe(false);
    expect(urlPasses('.+', config)).toBe(true);
  });
});

describe('planSectionCuration', () => {
  const sections = [
    section({ signature: 'blog', pageType: 'blog_post', totalPages: 40 }),
    section({ signature: 'home', pageType: 'homepage', totalPages: 1 }),
    section({ signature: 'legal', pageType: 'utility', totalPages: 5 }),
  ];

  it('spends the first pages on the most citable sections', () => {
    const plan = planSectionCuration(sections, 3);

    // Homepage first even though the blog section is far bigger.
    expect(plan.map((s) => s.signature)).toEqual(['home', 'blog', 'legal']);
    expect(plan.every((s) => s.sampleSize === 1)).toBe(true);
  });

  it('gives a small budget to the highest-value sections only', () => {
    const plan = planSectionCuration(sections, 2);

    expect(plan.map((s) => s.signature)).toEqual(['home', 'blog']);
  });

  it('deepens the biggest sections once every section has one page', () => {
    const plan = planSectionCuration(sections, 10);
    const sizes = Object.fromEntries(plan.map((s) => [s.signature, s.sampleSize]));

    expect(sizes.home).toBe(1); // only one page exists
    expect(sizes.blog).toBeGreaterThan(sizes.legal);
    expect(plan.reduce((sum, s) => sum + s.sampleSize, 0)).toBe(10);
  });

  it('never asks for more pages than a section actually has', () => {
    const plan = planSectionCuration(sections, 1000);
    const sizes = Object.fromEntries(plan.map((s) => [s.signature, s.sampleSize]));

    expect(sizes.home).toBe(1);
    expect(sizes.blog).toBe(40);
    expect(sizes.legal).toBe(5);
  });

  it('drops a section whose pages the caller excluded', () => {
    const withUrls = [
      section({
        signature: 'blog',
        pageType: 'blog_post',
        totalPages: 40,
        exampleUrls: ['https://example.com/blog/a'],
      }),
      section({
        signature: 'staging',
        pageType: 'informational',
        totalPages: 9,
        exampleUrls: ['https://staging.example.com/x'],
      }),
    ];

    const plan = planSectionCuration(withUrls, 5, {
      mode: 'auto',
      exclude: ['https://staging.example.com/*'],
    });

    expect(plan.map((s) => s.signature)).toEqual(['blog']);
  });

  it('spends nothing when there is no budget', () => {
    expect(planSectionCuration(sections, 0)).toEqual([]);
  });
});

describe('resolveBudget', () => {
  it('spends no more than the plan allows', () => {
    expect(resolveBudget({ planCap: 50, creditsRemaining: 1000 })).toEqual({
      pages: 50,
      limitedBy: 'plan',
    });
  });

  it('honours a caller asking for less than it could have', () => {
    expect(resolveBudget({ requested: 10, planCap: 50, creditsRemaining: 1000 })).toEqual({
      pages: 10,
      limitedBy: 'caller',
    });
  });

  it('will not scan more pages than the caller has credits for', () => {
    // One credit per page, so credits are the real ceiling.
    expect(resolveBudget({ requested: 100, planCap: 50, creditsRemaining: 7 })).toEqual({
      pages: 7,
      limitedBy: 'credits',
    });
  });

  it('stops at zero when the credits are gone', () => {
    expect(resolveBudget({ planCap: 50, creditsRemaining: 0 }).pages).toBe(0);
  });

  it('never returns a negative budget from an overdrawn account', () => {
    expect(resolveBudget({ planCap: 50, creditsRemaining: -5 }).pages).toBe(0);
  });

  it('falls back to the plan cap when credits are unlimited', () => {
    expect(resolveBudget({ planCap: 50, creditsRemaining: null })).toEqual({
      pages: 50,
      limitedBy: 'plan',
    });
  });
});

describe('planFlatCuration', () => {
  const urls = [
    url('https://example.com/terms', 'utility'),
    url('https://example.com/blog/b', 'blog_post'),
    url('https://example.com/', 'homepage'),
    url('https://example.com/blog/a', 'blog_post'),
  ];

  it('scans the homepage before the small print', () => {
    expect(planFlatCuration(urls, 2)).toEqual([
      'https://example.com/',
      'https://example.com/blog/b',
    ]);
  });

  it('keeps discovery order within one page type', () => {
    const plan = planFlatCuration(urls, 4);
    expect(plan.indexOf('https://example.com/blog/b')).toBeLessThan(
      plan.indexOf('https://example.com/blog/a'),
    );
  });

  it('applies the caller filters before spending the budget', () => {
    const plan = planFlatCuration(urls, 10, { mode: 'auto', exclude: ['*/terms'] });
    expect(plan).not.toContain('https://example.com/terms');
  });
});
