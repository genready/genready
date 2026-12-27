import { describe, expect, it } from 'vitest';
import { contentCategories } from '@shared/scoring';
import { getMetric } from '../config/metricRegistry';

/** The names in shared/scoring.ts and the keys that the API gives for them. */
const KEYS: Record<string, string> = {
  'Entity-to-Token Ratio': 'entity_ratio',
  'Filler Words': 'fluff_penalty',
  'Outbound Citation Density': 'outbound_citations',
  'Semantic Cohesion': 'semantic_cohesion',
  'DOM Heading Cleanliness': 'heading_cleanliness',
  'Table/List Density': 'table_list_density',
  'JSON-LD Schema': 'json_ld_schema',
  'Metadata Freshness': 'metadata_freshness',
  'Content Repetition': 'content_repetition',
  'AI Text': 'ai_text',
};

describe('the weights that the API gives', () => {
  const scored = contentCategories.flatMap((category) => category.metrics);

  it.each(scored.map((metric) => [metric.name, metric.weightInCategory]))(
    '%s has the weight of the score: %s',
    (name, weight) => {
      expect(getMetric(KEYS[name])?.weight).toBe(weight);
    },
  );

  it.each(['author_bonus', 'tone_alignment'])('%s has no weight, it changes the total', (key) => {
    expect(getMetric(key)?.weight).toBeUndefined();
  });
});
