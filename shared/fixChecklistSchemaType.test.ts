import { describe, it, expect } from 'vitest';
import { generateContentItems } from './fixChecklist';

const schemaItem = (likelyPageType: string | undefined) =>
  generateContentItems(
    { deterministicData: { enhanced_schema_analysis: { likelyPageType, detectedSchemas: [] } } },
    { breakdown: { 'JSON-LD Schema': 2 } } as any,
  ).find((i) => i.metric === 'Schema Markup')!;

describe('Schema Markup advice', () => {
  // example.com via MCP, 2026-10-03: "Add Unknown JSON-LD with these fields: ..."
  it('never tells the owner to add "Unknown" JSON-LD', () => {
    const item = schemaItem('Unknown');
    expect(item.fix).not.toContain('Unknown');
    expect(item.problem).not.toContain('"Unknown"');
    expect(item.fix).toContain('WebPage');
  });

  it('still names a detected page type', () => {
    expect(schemaItem('Recipe').fix).toContain('Add Recipe JSON-LD');
  });
});

describe('Topic Focus wording', () => {
  const topicItem = () =>
    generateContentItems(
      {
        deterministicData: {
          structural_signals: {
            heading_details: [
              { level: 1, text: 'robots.txt' },
              { level: 2, text: 'Contents' },
              { level: 2, text: 'Page version status' },
              { level: 2, text: 'History' },
              { level: 2, text: 'Standard' },
            ],
          },
        },
      },
      { breakdown: { 'Semantic Cohesion': 4.1 } } as any,
    ).find((i) => i.metric === 'Topic Focus')!;

  // en.wikipedia.org, 2026-10-03: "Your page title is ...", listing the
  // "Contents" box and the page-version banner as if they were sections.
  it('calls the H1 the main heading, not the page title', () => {
    expect(topicItem().problem).toContain('Your main heading is "robots.txt"');
    expect(topicItem().problem).not.toContain('page title');
  });

  it('leaves page chrome out of the listed sections', () => {
    const p = topicItem().problem;
    expect(p).toContain('"History"');
    expect(p).not.toContain('"Contents"');
    expect(p).not.toContain('"Page version status"');
  });
});
