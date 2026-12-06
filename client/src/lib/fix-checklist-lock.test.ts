import { describe, it, expect } from 'vitest';
import * as lock from './fix-checklist-lock';
import { ANON_CHECKLIST_TEASER, DEFAULT_CHECKLIST_TEASER } from './fix-checklist-lock';

// Signed-in users get the fix checklist on every scan, so the only locked
// checklist a viewer sees is the anonymous one.
describe('fix checklist teasers', () => {
  it('tells an anonymous visitor that a free account gives the checklist on every scan', () => {
    expect(ANON_CHECKLIST_TEASER).toBe(
      'Create a free account to get the fix checklist for every scan.',
    );
  });

  it('no longer builds a teaser from monthly grant usage', () => {
    expect(lock).not.toHaveProperty('lockedChecklistTeaser');
  });

  it('keeps the general teaser for the checklist', () => {
    expect(DEFAULT_CHECKLIST_TEASER).toContain('checklist');
  });
});
