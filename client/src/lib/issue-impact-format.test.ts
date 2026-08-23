import { describe, it, expect } from 'vitest';
import type { SectionImpact } from './api-domains';
import {
  formatAffectedCount,
  hasEvidenceLine,
  formatEvidenceLine,
  formatRescanLabel,
  formatExamplesHeading,
} from './issue-impact-format';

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
  it('renders an exact count plainly, no tilde', () => {
    expect(formatAffectedCount(3, 'exact')).toBe('3 pages affected');
  });

  it('renders a singular exact count', () => {
    expect(formatAffectedCount(1, 'exact')).toBe('1 page affected');
  });

  it('renders a high-confidence estimate with a tilde', () => {
    expect(formatAffectedCount(1240, 'high')).toBe('~1,240 pages affected');
  });

  it('renders a medium-confidence estimate with a tilde', () => {
    expect(formatAffectedCount(40, 'medium')).toBe('~40 pages affected');
  });

  it('renders a low-confidence estimate with a tilde', () => {
    expect(formatAffectedCount(200, 'low')).toBe('~200 pages affected');
  });

  it('renders a singular estimated count with a tilde', () => {
    expect(formatAffectedCount(1, 'high')).toBe('~1 page affected');
  });

  it('adds thousands separators', () => {
    expect(formatAffectedCount(12345, 'medium')).toBe('~12,345 pages affected');
  });
});

describe('hasEvidenceLine', () => {
  it('is false for an empty bySection', () => {
    expect(hasEvidenceLine([])).toBe(false);
  });

  it('is true when at least one section is present', () => {
    expect(hasEvidenceLine([blogImpact])).toBe(true);
  });
});

describe('formatEvidenceLine', () => {
  it('returns an empty string for an empty bySection', () => {
    expect(formatEvidenceLine([], 'high')).toBe('');
  });

  it('builds a single-section line and appends confidence when not exact', () => {
    expect(formatEvidenceLine([blogImpact], 'high')).toBe(
      'Blog posts - 12 of 12 sampled (high confidence)',
    );
  });

  it('omits the confidence tier when the count is exact', () => {
    expect(formatEvidenceLine([blogImpact], 'exact')).toBe('Blog posts - 12 of 12 sampled');
  });

  it('joins evidence across two sections for a metric that spans both', () => {
    expect(formatEvidenceLine([blogImpact, docsImpact], 'medium')).toBe(
      'Blog posts - 12 of 12 sampled; Docs - 3 of 5 sampled (medium confidence)',
    );
  });

  it('renders low confidence the same way as the other estimated tiers', () => {
    expect(formatEvidenceLine([docsImpact], 'low')).toBe('Docs - 3 of 5 sampled (low confidence)');
  });
});

describe('formatRescanLabel', () => {
  it('formats a plural count', () => {
    expect(formatRescanLabel(12)).toBe('Re-scan 12 pages');
  });

  it('handles the singular case', () => {
    expect(formatRescanLabel(1)).toBe('Re-scan 1 page');
  });

  it('handles a count of zero', () => {
    expect(formatRescanLabel(0)).toBe('Re-scan 0 pages');
  });

  it('when scannedPageCount exceeds the example count, the label must follow the examples actually being re-scanned', () => {
    // The re-scan control posts issue.examplePages (capped at 25), so the
    // caller must label it with examplePages.length, not the larger,
    // uncapped scannedPageCount - otherwise the button promises more than
    // it delivers, exactly the kind of overclaiming this feature exists to
    // prevent.
    const scannedPageCount = 40;
    const exampleCount = 25;
    expect(formatRescanLabel(exampleCount)).toBe('Re-scan 25 pages');
    expect(formatRescanLabel(exampleCount)).not.toBe(formatRescanLabel(scannedPageCount));
  });
});

describe('formatExamplesHeading', () => {
  it('states how many examples are shown, not that the list is complete', () => {
    expect(formatExamplesHeading(25)).toBe('Example pages (25 shown)');
  });

  it('handles a single example', () => {
    expect(formatExamplesHeading(1)).toBe('Example page');
  });
});
