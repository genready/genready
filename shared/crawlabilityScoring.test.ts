import { describe, it, expect } from 'vitest';
import {
  CRAWLABILITY_SCORING_VERSION,
  aiDirectivesScore,
  crawlabilityScoringVersionOf,
} from './crawlabilityScoring';

describe('crawlability scoring version', () => {
  it('reads the version a report was scored under', () => {
    expect(crawlabilityScoringVersionOf({ scoringVersion: 7 })).toBe(7);
  });

  it('reads a report from before the version was stored as version 1', () => {
    expect(crawlabilityScoringVersionOf({})).toBe(1);
    expect(crawlabilityScoringVersionOf(null)).toBe(1);
    expect(crawlabilityScoringVersionOf(undefined)).toBe(1);
  });

  it('does not trust a value that is not a version number', () => {
    expect(crawlabilityScoringVersionOf({ scoringVersion: 'latest' })).toBe(1);
    expect(crawlabilityScoringVersionOf({ scoringVersion: 0 })).toBe(1);
  });

  it('never goes below the first version', () => {
    expect(CRAWLABILITY_SCORING_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe('points for the meta tags', () => {
  it('takes all points for noindex, and half for a tag that no AI search engine reads', () => {
    expect(aiDirectivesScore({})).toBe(8);
    expect(aiDirectivesScore({ noindex: true, noai: true })).toBe(0);
    expect(aiDirectivesScore({ noai: true })).toBe(4);
    expect(aiDirectivesScore({ noimageai: true })).toBe(4);
  });

  it('shows a report from before version 9 with the points it got', () => {
    expect(aiDirectivesScore({ noai: true }, 8)).toBe(0);
    expect(aiDirectivesScore({ noimageai: true }, 8)).toBe(4);
  });
});
