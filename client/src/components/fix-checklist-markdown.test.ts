import { describe, it, expect } from 'vitest';
import { generateMarkdown } from './fix-checklist';

describe('copied fix checklist', () => {
  const md = generateMarkdown(
    [
      {
        severity: 'high',
        category: 'content',
        metric: 'Schema Markup',
        problem: 'No schema.',
        fix: 'Add Article JSON-LD.',
      },
    ],
    'www.theverge.com',
    'https://www.theverge.com/2024/5/13/24155493/openai-gpt-4o',
  );

  // ACC-17: the copied text named only the domain, so an AI assistant could
  // not tell which page or template the fixes were for.
  it('names the exact page and says what to do', () => {
    expect(md).toContain('Page: https://www.theverge.com/2024/5/13/24155493/openai-gpt-4o');
    expect(md).toContain('Fix these issues on this page, or in the template that renders it.');
  });

  it('keeps the items', () => {
    expect(md).toContain('- [ ] **Schema Markup**: No schema. → Add Article JSON-LD.');
  });
});
