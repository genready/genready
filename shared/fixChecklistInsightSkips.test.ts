import { describe, it, expect } from 'vitest';
import { generateContentItems } from './fixChecklist';

// A 28-word contact page had a Thin Content issue in its insights, but the
// checklist dropped it: the Tables and Lists skip pattern /table|list/
// matched "extractable" (and "citable" in Claim Strength).
describe('content insight issues next to a Tables and Lists item', () => {
  const items = generateContentItems(
    {
      deterministicData: {
        helpful_content_signals: { list_count: 0, table_count: 0, word_count: 28 },
        content_insights: {
          pageSummary: {
            quickWins: [],
            topIssues: [
              {
                type: 'Thin Content',
                count: 28,
                impact: 'low',
                description:
                  'Only 28 words of extractable content for a ContactPage page. This page type typically needs at least 60 words for reliable AI citation context.',
              },
              {
                type: 'Claim Strength',
                count: 0,
                impact: 'medium',
                description:
                  'Only 0% of sentences score as high-claim. Average claim score is 0.27, meaning most sentences lack citable substance.',
              },
              {
                type: 'Tables and Lists',
                count: 0,
                impact: 'high',
                description: 'Only 0% of content uses tables or lists.',
              },
            ],
          },
        },
      },
    },
    { breakdown: { 'Table/List Density': 1 } } as any,
  );
  const metrics = items.map((i) => i.metric);

  it('has the Tables and Lists item', () => {
    expect(metrics).toContain('Tables and Lists');
  });

  it('keeps Thin Content and Claim Strength', () => {
    expect(metrics).toContain('Thin Content');
    expect(metrics).toContain('Claim Strength');
  });

  it('says how to fix Thin Content and Claim Strength', () => {
    const fix = (metric: string) => items.find((i) => i.metric === metric)?.fix ?? '';
    expect(fix('Thin Content')).toContain(
      'add what is missing: numbers, dates, named examples and real cases',
    );
    expect(fix('Claim Strength')).toContain('a name, a number, a date or a result');
  });

  it('still drops the insight that repeats the Tables and Lists item', () => {
    expect(metrics.filter((m) => m === 'Tables and Lists')).toHaveLength(1);
  });
});
