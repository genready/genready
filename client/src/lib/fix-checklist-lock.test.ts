import { describe, it, expect } from 'vitest';
import { lockedChecklistTeaser, DEFAULT_CHECKLIST_TEASER } from './fix-checklist-lock';

// A Free user's 4th domain showed a locked checklist and "Upgrade to unlock"
// with no reason, which reads like a bug.
describe('lockedChecklistTeaser', () => {
  it('says the monthly free checklists are used, and when more come', () => {
    const text = lockedChecklistTeaser({
      fullReportGrants: { usedThisMonth: 3, cap: 3 },
      periodEnd: '2026-11-03',
    });
    expect(text).toBe(
      'You have used your 3 free fix checklists for this month, so this one is locked. You get 3 more on Nov 4. Subscribe for a fix checklist on every scan.',
    );
  });

  it('keeps the general teaser while free checklists are left', () => {
    expect(
      lockedChecklistTeaser({
        fullReportGrants: { usedThisMonth: 1, cap: 3 },
        periodEnd: '2026-11-03',
      }),
    ).toBe(DEFAULT_CHECKLIST_TEASER);
  });

  it('keeps the general teaser for a plan with no free checklists, or no usage yet', () => {
    expect(
      lockedChecklistTeaser({
        fullReportGrants: { usedThisMonth: 0, cap: 0 },
        periodEnd: '2026-11-03',
      }),
    ).toBe(DEFAULT_CHECKLIST_TEASER);
    expect(lockedChecklistTeaser(undefined)).toBe(DEFAULT_CHECKLIST_TEASER);
  });
});
