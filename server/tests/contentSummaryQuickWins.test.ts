import { describe, it, expect, vi, afterEach } from 'vitest';
import { buildContentSummary } from '../services/contentSummaryService';

function params(input: Record<string, any> = {}) {
  const { densitySignals: densityOver, ...over } = input;
  return {
    densitySignals: {
      entityRatio: 0.1,
      entityScore: 5,
      fluffPercentage: 12,
      fluffScore: 5,
      totalTokens: 600,
      entityCount: 10,
      topicCount: 2,
      nounChunkCount: 30,
      numericCount: 1,
      fluffWords: [
        { word: 'really', count: 4 },
        { word: 'very', count: 3 },
      ],
      claimDensity: { avgScore: 0.3, highClaimPct: 10, score: 4 },
      examples: {
        weakSentences: [
          {
            text: 'Our platform might possibly improve your results.',
            suggestion: 'Too vague, remove "might" and add a concrete fact',
            fillerWords: [],
            hasEntities: false,
          },
          {
            text: 'It is really very easy to get started today.',
            suggestion: 'Remove "really" and "very", nothing specific to cite',
            fillerWords: ['really', 'very'],
            hasEntities: false,
          },
        ],
        undatedTimeSentence: 'We currently support every major framework.',
        topClaimSentence: 'Teams using Acme ship 40% faster.',
      },
      ...densityOver,
    },
    structuralSignals: {
      table_list_density: 5,
      heading_hierarchy_violations: 0,
      duplicate_heading_count: 0,
    },
    freshnessSignals: { temporal_word_density: 0 },
    uniquenessSignals: { ttr: 0.5, uniqueWords: 300, totalWords: 600 } as any,
    factualitySignals: { body_external_link_density: 0 },
    frontLoadedDensity: { score: 5 },
    extractedWordCount: 900,
    rawStaticWordCount: 900,
    pageType: 'Article',
    ...over,
  } as any;
}

// PRO-02: the Quick Wins named nothing on the page ("Rewrite vague sentences
// to include at least one specific fact..."). Each now quotes a sentence.
describe('Quick Wins quote the page', () => {
  afterEach(() => vi.useRealTimers());

  it('names a filler word and a sentence that uses it', () => {
    const wins = buildContentSummary(params()).quickWins;
    expect(wins).toContain(
      'Remove or replace "really" (4x) and "very" (3x) with specific details. For example: "It is really very easy to get started today."',
    );
  });

  it('asks for numbers in a quoted sentence', () => {
    const wins = buildContentSummary(params()).quickWins;
    expect(wins.join('\n')).toMatch(
      /numbers.*"Our platform might possibly improve your results\."/,
    );
  });

  it('gives every quoted sentence at most once', () => {
    const wins = buildContentSummary(params()).quickWins;
    const quoted = wins.flatMap((w) => w.match(/"[^"]{20,}"/g) ?? []);
    expect(new Set(quoted).size).toBe(quoted.length);
  });

  it('falls back to the general advice when the page gave nothing to quote', () => {
    const wins = buildContentSummary(params({ densitySignals: { examples: undefined } })).quickWins;
    expect(wins).toContain(
      'Remove or replace "really" (4x) and "very" (3x) with specific details.',
    );
  });

  it('dates the freshness example from today, not a fixed year', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-07T10:00:00Z'));
    const wins = buildContentSummary(
      params({
        densitySignals: {
          fluffScore: 9,
          entityScore: 9,
          claimDensity: { avgScore: 0.9, highClaimPct: 50, score: 9 },
        },
      }),
    ).quickWins;
    expect(wins).toContain(
      'Add dates to time-bound claims like "We currently support every major framework." (for example "as of October 2026").',
    );
    expect(wins.join(' ')).not.toContain('2024');
  });

  it('points the source advice at the strongest claim', () => {
    const wins = buildContentSummary(
      params({
        densitySignals: {
          fluffScore: 9,
          entityScore: 9,
          claimDensity: { avgScore: 0.9, highClaimPct: 50, score: 9 },
        },
      }),
    ).quickWins;
    expect(wins).toContain(
      'Link to 2-3 authoritative external sources that back up your key claims, starting with "Teams using Acme ship 40% faster."',
    );
  });
});

// A 28-word contact page was told it "needs at least 500 words" by the verdict
// and a Quick Win, while its Thin Content issue said 60.
describe('thin content uses the page-type threshold everywhere', () => {
  const wins = (extractedWordCount: number, pageType: string) =>
    buildContentSummary(
      params({
        extractedWordCount,
        rawStaticWordCount: extractedWordCount,
        pageType,
        densitySignals: { fluffPercentage: 2, fluffScore: 9, entityScore: 9 },
        factualitySignals: { body_external_link_density: 5 },
      }),
    ).quickWins.join(' ');

  it('reminds of a contact page below 60 words, not below 500', () => {
    expect(wins(28, 'ContactPage')).toContain('This page has 28 words');
    expect(wins(70, 'ContactPage')).not.toContain('This page has');
  });

  it('still reminds of an article below 500', () => {
    expect(wins(120, 'Article')).toContain('This page has 120 words');
    expect(wins(600, 'Article')).not.toContain('This page has');
  });

  it('uses the right article before the page type', () => {
    const thin = (pageType: string) =>
      buildContentSummary(
        params({
          extractedWordCount: 20,
          rawStaticWordCount: 20,
          pageType,
          densitySignals: { fluffPercentage: 2, fluffScore: 9, entityScore: 9, claimDensity: null },
        }),
      ).topIssues.find((i) => i.type === 'Thin Content')?.description;
    expect(thin('Article')).toContain('content for an Article page.');
    expect(thin('ContactPage')).toContain('content for a ContactPage page.');
  });

  it('says that a short page can be right', () => {
    const summary = buildContentSummary(
      params({ extractedWordCount: 28, rawStaticWordCount: 28, pageType: 'ContactPage' }),
    );
    expect(summary.verdict).toContain('only 28 words');
    expect(summary.verdict).toContain('That can be right');
  });
});

describe('non-English pages', () => {
  it('says which metrics are English-only', () => {
    const summary = buildContentSummary(params({ pageLanguage: 'fr' }));
    expect(summary.pageTypeNote.startsWith('This page is in French.')).toBe(true);
  });

  it('adds no note for English or undeclared pages', () => {
    expect(buildContentSummary(params({ pageLanguage: 'en' })).pageTypeNote).not.toContain(
      'This page is in',
    );
    expect(buildContentSummary(params()).pageTypeNote).not.toContain('This page is in');
  });
});
