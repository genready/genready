import { describe, it, expect } from 'vitest';
import type { ChecklistItem } from '@shared/fixChecklist';
import { recommendationsFromChecklist } from '../utils/apiResponseTransformer';

const item = (over: Partial<ChecklistItem>): ChecklistItem => ({
  severity: 'medium',
  category: 'content',
  metric: 'Heading Structure',
  problem: 'Found 0 H1 tags.',
  fix: 'Use exactly one H1.',
  ...over,
});

// Recommendations used to be read from an LLM field the pipeline stopped
// writing, so every paid report returned an empty list. They are now the top
// of the fix checklist the same report carries.
describe('recommendationsFromChecklist', () => {
  it('turns checklist items into recommendations, most severe first', () => {
    const recs = recommendationsFromChecklist([
      item({ severity: 'low', metric: 'Internal Links', fix: 'Link related pages.' }),
      item({
        severity: 'critical',
        category: 'crawlability',
        metric: 'AI Access Rules',
        fix: 'Allow GPTBot.',
      }),
      item({ severity: 'high', metric: 'Schema Markup', fix: 'Add Article JSON-LD.' }),
    ]);

    expect(recs).toEqual([
      {
        priority: 'high',
        category: 'crawlability',
        title: 'AI Access Rules',
        description: 'Allow GPTBot.',
      },
      {
        priority: 'high',
        category: 'content',
        title: 'Schema Markup',
        description: 'Add Article JSON-LD.',
      },
      {
        priority: 'low',
        category: 'content',
        title: 'Internal Links',
        description: 'Link related pages.',
      },
    ]);
  });

  it('keeps at most ten', () => {
    const many = Array.from({ length: 14 }, (_, i) => item({ metric: `M${i}` }));
    expect(recommendationsFromChecklist(many)).toHaveLength(10);
  });

  it('is empty when there is nothing to fix', () => {
    expect(recommendationsFromChecklist([])).toEqual([]);
  });
});

import { transformReportForApi } from '../utils/apiResponseTransformer';

describe('content details for a non-English page', () => {
  it('leaves out Filler Words and AI Text instead of showing a default', () => {
    const report = {
      id: 'r1',
      url: 'https://fr.example.org/a',
      status: 'complete',
      createdAt: new Date(),
      updatedAt: new Date(),
      deterministicData: {
        page_language: 'fr',
        density_signals: { entityScore: 9, fluffScore: 10, totalTokens: 900 },
        ai_text_signals: { score: 9.6 },
      },
      aiPromptResults: {},
    } as any;
    const details = transformReportForApi(report, 'content').scores.details;
    expect(details.fluff_penalty).toBeUndefined();
    expect(details.ai_text).toBeUndefined();
    expect(details.entity_ratio).toBeDefined();
  });
});
