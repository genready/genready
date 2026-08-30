import { describe, it, expect } from 'vitest';
import { letterGrade, verdictLine, sectionGrades, groupedSectionGrades } from './siteGrades';

describe('letterGrade', () => {
  it('maps boundaries correctly', () => {
    expect(letterGrade(95)).toBe('A+');
    expect(letterGrade(94.9)).toBe('A');
    expect(letterGrade(90)).toBe('A');
    expect(letterGrade(85)).toBe('A-');
    expect(letterGrade(80)).toBe('B+');
    expect(letterGrade(75)).toBe('B');
    expect(letterGrade(70)).toBe('B-');
    expect(letterGrade(65)).toBe('C+');
    expect(letterGrade(60)).toBe('C');
    expect(letterGrade(55)).toBe('C-');
    expect(letterGrade(45)).toBe('D');
    expect(letterGrade(44.9)).toBe('F');
    expect(letterGrade(0)).toBe('F');
  });
});

describe('verdictLine', () => {
  it('composes strong/weak phrases with agent standards', () => {
    expect(verdictLine({ content: 80, crawlability: 50, agentDetectedCount: 0 })).toBe(
      'Strong content, weak agent access, no agent standards',
    );
    expect(verdictLine({ content: 60, crawlability: 80, agentDetectedCount: 2 })).toBe(
      'Decent content, strong agent access, early agent standards',
    );
    expect(verdictLine({ content: 40, crawlability: 60, agentDetectedCount: 4 })).toBe(
      'Weak content, decent agent access, agent-ready standards',
    );
  });
  it('omits agent clause when count is null (legacy runs)', () => {
    expect(verdictLine({ content: 80, crawlability: 80, agentDetectedCount: null })).toBe(
      'Strong content, strong agent access',
    );
  });
});

describe('sectionGrades', () => {
  const page = (url: string, overall: number | null) => ({ url, overall });
  it('groups by first path segment with min-3 threshold, rest into "other"', () => {
    const pages = [
      page('https://x.com/blog/a', 80),
      page('https://x.com/blog/b', 90),
      page('https://x.com/blog/c', 70),
      page('https://x.com/docs/a', 60),
      page('https://x.com/pricing', 50),
    ];
    const result = sectionGrades(pages);
    expect(result).toEqual([
      { section: '/blog', pageCount: 3, avgOverall: 80, grade: 'B+' },
      { section: 'other', pageCount: 2, avgOverall: 55, grade: 'C-' },
    ]);
  });
  it('excludes null-score pages from grouping', () => {
    const pages = [
      page('https://x.com/', 90),
      page('https://x.com/a', 80),
      page('https://x.com/b', null),
    ];
    const result = sectionGrades(pages, 1);
    const total = result.reduce((sum, s) => sum + s.pageCount, 0);
    expect(total).toBe(2);
  });
  it('falls back to page-type grouping when no path section meets the threshold', () => {
    const pages = [
      { url: 'https://x.com/a', overall: 80, pageType: 'blog_post' },
      { url: 'https://x.com/b', overall: 70, pageType: 'blog_post' },
      { url: 'https://x.com/c', overall: 90, pageType: 'blog_post' },
    ];
    const result = sectionGrades(pages);
    expect(result).toEqual([{ section: 'blog_post', pageCount: 3, avgOverall: 80, grade: 'B+' }]);
  });
  it('returns [] for empty input', () => {
    expect(sectionGrades([])).toEqual([]);
  });
});

describe('groupedSectionGrades', () => {
  it('reports path grouping when URL sections are big enough to name', () => {
    const pages = [
      { url: 'https://x.com/blog/a', overall: 40, pageType: 'blog_post' },
      { url: 'https://x.com/blog/b', overall: 50, pageType: 'blog_post' },
      { url: 'https://x.com/blog/c', overall: 60, pageType: 'blog_post' },
    ];
    const result = groupedSectionGrades(pages);
    expect(result.mode).toBe('path');
    expect(result.sections[0].section).toBe('/blog');
  });

  it('reports pageType grouping when it falls back to it', () => {
    // Every path segment is unique, so no path bucket reaches minPages and
    // the page-type fallback is what actually produced these cards.
    const pages = [
      { url: 'https://x.com/a', overall: 40, pageType: 'blog_post' },
      { url: 'https://x.com/b', overall: 50, pageType: 'blog_post' },
      { url: 'https://x.com/c', overall: 60, pageType: 'blog_post' },
    ];
    const result = groupedSectionGrades(pages);
    expect(result.mode).toBe('pageType');
    expect(result.sections[0].section).toBe('blog_post');
  });

  it('agrees with sectionGrades on the sections themselves', () => {
    const pages = [
      { url: 'https://x.com/docs/a', overall: 70, pageType: 'documentation' },
      { url: 'https://x.com/docs/b', overall: 80, pageType: 'documentation' },
      { url: 'https://x.com/docs/c', overall: 90, pageType: 'documentation' },
    ];
    expect(groupedSectionGrades(pages).sections).toEqual(sectionGrades(pages));
  });
});
