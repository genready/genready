import { describe, it, expect } from 'vitest';
import type { AggregatedIssue, ExamplePage, SectionImpact } from './api-domains';
import {
  formatAffectedCount,
  hasEvidenceLine,
  formatEvidenceLine,
  formatRescanLabel,
  formatExamplesHeading,
} from './issue-impact-format';

// Every formatter reads its number(s) off a whole AggregatedIssue rather
// than a bare primitive, precisely so a fixture can catch a formatter
// reading the wrong field. To make that catchable, every fixture below
// keeps affectedPageCount, scannedPageCount, and examplePages.length
// distinct from one another (and, deliberately, from the value each test
// asserts on) - the two fields not under test in a given `describe` block
// act as "distractors": if a formatter is edited to read the wrong one, a
// test asserting on the field-under-test would then observe the
// distractor's value instead, which the fixture guarantees is different.
const DISTRACTOR_AFFECTED = 777;
const DISTRACTOR_SCANNED = 33;
const DISTRACTOR_EXAMPLES = 9;

function makeExamplePages(count: number): ExamplePage[] {
  return Array.from({ length: count }, (_, i) => ({
    reportId: `r${i}`,
    url: `https://x.com/page-${i}`,
    severity: 'high' as const,
    problem: 'x',
  }));
}

function makeIssue(overrides: Partial<AggregatedIssue> = {}): AggregatedIssue {
  return {
    metric: 'author-schema',
    category: 'content',
    maxSeverity: 'high',
    affectedPageCount: DISTRACTOR_AFFECTED,
    scannedPageCount: DISTRACTOR_SCANNED,
    confidence: 'exact',
    bySection: [],
    examplePages: makeExamplePages(DISTRACTOR_EXAMPLES),
    commonFix: 'Add author schema',
    commonProblem: 'No author schema',
    ...overrides,
  };
}

const blogImpact: SectionImpact = {
  signature: 'blog_post:/blog/{slug}',
  label: 'Blog posts',
  pageType: 'blog_post',
  prevalence: {
    estimatedCount: 1240,
    lowerCount: 939,
    upperCount: 1240,
    confidence: 'high',
    sampled: 12,
    flagged: 12,
    sectionSize: 1240,
  },
};

const docsImpact: SectionImpact = {
  signature: 'doc:/docs/{slug}',
  label: 'Docs',
  pageType: 'doc',
  prevalence: {
    estimatedCount: 40,
    lowerCount: 30,
    upperCount: 45,
    confidence: 'medium',
    sampled: 5,
    flagged: 3,
    sectionSize: 40,
  },
};

describe('formatAffectedCount', () => {
  // affectedPageCount is the field under test; scannedPageCount (33) and
  // examplePages.length (9, via makeIssue's defaults) are distractors that
  // never match the target value below, so a swap to either would fail.
  it('renders an exact count plainly, no tilde', () => {
    const issue = makeIssue({ affectedPageCount: 3, confidence: 'exact' });
    expect(formatAffectedCount(issue)).toBe('3 pages affected');
  });

  it('renders a singular exact count', () => {
    const issue = makeIssue({ affectedPageCount: 1, confidence: 'exact' });
    expect(formatAffectedCount(issue)).toBe('1 page affected');
  });

  it('renders a high-confidence estimate with a tilde', () => {
    const issue = makeIssue({ affectedPageCount: 1240, confidence: 'high' });
    expect(formatAffectedCount(issue)).toBe('~1,240 pages affected');
  });

  it('renders a medium-confidence estimate with a tilde', () => {
    const issue = makeIssue({ affectedPageCount: 400, confidence: 'medium' });
    expect(formatAffectedCount(issue)).toBe('~400 pages affected');
  });

  it('renders a low-confidence estimate with a tilde', () => {
    const issue = makeIssue({ affectedPageCount: 200, confidence: 'low' });
    expect(formatAffectedCount(issue)).toBe('~200 pages affected');
  });

  it('renders a singular estimated count with a tilde', () => {
    const issue = makeIssue({ affectedPageCount: 1, confidence: 'high' });
    expect(formatAffectedCount(issue)).toBe('~1 page affected');
  });

  it('adds thousands separators', () => {
    const issue = makeIssue({ affectedPageCount: 12345, confidence: 'medium' });
    expect(formatAffectedCount(issue)).toBe('~12,345 pages affected');
  });
});

describe('hasEvidenceLine', () => {
  it('is false for an empty bySection', () => {
    expect(hasEvidenceLine(makeIssue({ bySection: [] }))).toBe(false);
  });

  it('is true when at least one section is present', () => {
    expect(hasEvidenceLine(makeIssue({ bySection: [blogImpact] }))).toBe(true);
  });
});

describe('formatEvidenceLine', () => {
  it('returns an empty string for an empty bySection', () => {
    expect(formatEvidenceLine(makeIssue({ bySection: [], confidence: 'high' }))).toBe('');
  });

  it('builds a single-section line and appends confidence when not exact', () => {
    const issue = makeIssue({ bySection: [blogImpact], confidence: 'high' });
    expect(formatEvidenceLine(issue)).toBe('/blog/*: 12 of 12 sampled (high confidence)');
  });

  it('omits the confidence tier when the count is exact', () => {
    const issue = makeIssue({ bySection: [blogImpact], confidence: 'exact' });
    expect(formatEvidenceLine(issue)).toBe('/blog/*: 12 of 12 sampled');
  });

  it('joins evidence across two sections for a metric that spans both', () => {
    const issue = makeIssue({ bySection: [blogImpact, docsImpact], confidence: 'medium' });
    expect(formatEvidenceLine(issue)).toBe(
      '/blog/*: 12 of 12 sampled; /docs/*: 3 of 5 sampled (medium confidence)',
    );
  });

  it('renders low confidence the same way as the other estimated tiers', () => {
    const issue = makeIssue({ bySection: [docsImpact], confidence: 'low' });
    expect(formatEvidenceLine(issue)).toBe('/docs/*: 3 of 5 sampled (low confidence)');
  });

  // Section labels come from a page-type guess, so one site can yield
  // "Blog posts - C", "Blog posts" and "Blog posts - Blog" side by side.
  // The URL pattern is what actually tells the sections apart.
  it('names each section by its URL pattern, not its page-type label', () => {
    const at = (signature: string, label: string): SectionImpact => ({
      ...blogImpact,
      signature,
      label,
    });
    const issue = makeIssue({
      bySection: [
        at('blog_post:/c/{slug}', 'Blog posts - C'),
        at('blog_post:/blog/{slug}/{slug}', 'Blog posts - Blog'),
      ],
      confidence: 'exact',
    });
    expect(formatEvidenceLine(issue)).toBe('/c/*: 12 of 12 sampled; /blog/*/*: 12 of 12 sampled');
  });

  it('keeps the label when the pattern has no fixed path to show', () => {
    const at = (signature: string, label: string): SectionImpact => ({
      ...blogImpact,
      signature,
      label,
    });
    const issue = makeIssue({
      bySection: [
        at('informational:/{slug}', 'Top-level pages'),
        at('homepage:/', 'Homepage'),
        at('blog_post:__other__', 'Other blog posts'),
      ],
      confidence: 'exact',
    });
    expect(formatEvidenceLine(issue)).toBe(
      'Top-level pages: 12 of 12 sampled; Homepage: 12 of 12 sampled; Other blog posts: 12 of 12 sampled',
    );
  });

  it('drops the clusterer dedupe suffix unless it is still needed', () => {
    const at = (signature: string, label: string): SectionImpact => ({
      ...blogImpact,
      signature,
      label,
    });
    expect(
      formatEvidenceLine(
        makeIssue({
          bySection: [
            at('blog_post:/{slug}', 'Blog posts (2)'),
            at('blog_post:/c/{slug}', 'Blog posts'),
          ],
          confidence: 'exact',
        }),
      ),
    ).toBe('Blog posts: 12 of 12 sampled; /c/*: 12 of 12 sampled');
    expect(
      formatEvidenceLine(
        makeIssue({
          bySection: [
            at('blog_post:/{slug}', 'Blog posts (2)'),
            at('blog_post:__other__', 'Blog posts'),
          ],
          confidence: 'exact',
        }),
      ),
    ).toBe('Blog posts (2): 12 of 12 sampled; Blog posts: 12 of 12 sampled');
  });

  it('adds the label when two sections share a URL pattern', () => {
    const issue = makeIssue({
      bySection: [
        { ...blogImpact, signature: 'blog_post:/c/{slug}', label: 'Blog posts' },
        { ...blogImpact, signature: 'product:/c/{slug}', label: 'Products' },
      ],
      confidence: 'exact',
    });
    expect(formatEvidenceLine(issue)).toBe(
      '/c/* (Blog posts): 12 of 12 sampled; /c/* (Products): 12 of 12 sampled',
    );
  });
});

describe('formatRescanLabel', () => {
  // examplePages.length is the field under test; affectedPageCount (777)
  // and scannedPageCount (33, via makeIssue's defaults) are distractors
  // that never match the target counts below.
  it('formats a plural count', () => {
    const issue = makeIssue({ examplePages: makeExamplePages(12) });
    expect(formatRescanLabel(issue)).toBe('Re-scan 12 pages');
  });

  it('handles the singular case', () => {
    const issue = makeIssue({ examplePages: makeExamplePages(1) });
    expect(formatRescanLabel(issue)).toBe('Re-scan 1 page');
  });

  it('handles a count of zero', () => {
    const issue = makeIssue({ examplePages: makeExamplePages(0) });
    expect(formatRescanLabel(issue)).toBe('Re-scan 0 pages');
  });

  // The regression this task exists to fix: the re-scan button posts
  // issue.examplePages (capped at 25) to onRescan, so its label must follow
  // examplePages.length even when scannedPageCount is larger. A formatter
  // that reads scannedPageCount instead would render "Re-scan 40 pages"
  // here and re-scan only 25 - the exact bug fix round 1 corrected, and the
  // one fix round 2 exists to make un-reintroducible.
  it('when scannedPageCount exceeds the example count, the label must follow the examples actually being re-scanned', () => {
    const issue = makeIssue({
      affectedPageCount: 1240,
      scannedPageCount: 40,
      examplePages: makeExamplePages(25),
    });
    expect(formatRescanLabel(issue)).toBe('Re-scan 25 pages');
    expect(formatRescanLabel(issue)).not.toBe(`Re-scan ${issue.scannedPageCount} pages`);
  });
});

describe('formatExamplesHeading', () => {
  // examplePages.length is the field under test; affectedPageCount and
  // scannedPageCount are distractors, deliberately larger and distinct.
  it('states how many examples are shown, not that the list is complete', () => {
    const issue = makeIssue({
      affectedPageCount: 1240,
      scannedPageCount: 40,
      examplePages: makeExamplePages(25),
    });
    expect(formatExamplesHeading(issue)).toBe('Example pages (25 shown)');
  });

  it('handles a single example', () => {
    const issue = makeIssue({ examplePages: makeExamplePages(1) });
    expect(formatExamplesHeading(issue)).toBe('Example page');
  });
});
