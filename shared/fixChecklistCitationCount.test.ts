import { describe, it, expect } from 'vitest';
import { generateContentItems } from './fixChecklist';

// The report's "Links to Sources" row counts the source links in the content.
// The checklist counted every external link on the page, navigation and footer
// included, so one report said "0 in content" and its fix list said
// "Only 14 outbound links in 1,375 words".
const citationProblem = (deterministicData: unknown) =>
  generateContentItems({ deterministicData }, {
    breakdown: { 'Outbound Citation Density': 1 },
  } as any).find((i) => i.metric === 'Links to Sources')?.problem;

describe('Links to Sources checklist item', () => {
  it('counts the source links in the content, like the report row', () => {
    const problem = citationProblem({
      factuality_signals: { body_external_links: 0, body_external_link_density: 0 },
      structural_analysis: { link_analysis: { external_links: 14 } },
      helpful_content_signals: { word_count: 1375 },
    });
    expect(problem).toBe('Only 0 source links in the content (1,375 words).');
  });

  it('says link, not links, for one', () => {
    const problem = citationProblem({
      factuality_signals: { body_external_links: 1, body_external_link_density: 0.7 },
      structural_analysis: { link_analysis: { external_links: 9 } },
    });
    expect(problem).toBe('Only 1 source link in the content.');
  });

  it('falls back to the whole-page count for a report without the content count', () => {
    const problem = citationProblem({
      structural_analysis: { link_analysis: { external_links: 3 } },
      helpful_content_signals: { word_count: 900 },
    });
    expect(problem).toBe('Only 3 outbound links in 900 words.');
  });
});
