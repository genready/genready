import { describe, it, expect } from 'vitest';
import { getEntitlements } from '@shared/plans';
import { apiReportEntitlements, webReportEntitlements } from '../services/entitlementService';

describe('webReportEntitlements', () => {
  it('Free, also without an account: the fix checklist only', () => {
    expect([...webReportEntitlements('free')]).toEqual(['report.fixChecklist']);
    expect([...webReportEntitlements(null)]).toEqual(['report.fixChecklist']);
  });
  it('a paid plan already has the checklist, so nothing is added', () => {
    expect(webReportEntitlements('pro')).toEqual(getEntitlements('pro'));
  });
});

describe('apiReportEntitlements', () => {
  it('Free: the fix checklist only, as on the website', () => {
    expect([...apiReportEntitlements('free')]).toEqual(['report.fixChecklist']);
  });
  it('a paid plan keeps its features', () => {
    expect(apiReportEntitlements('pro')).toEqual(getEntitlements('pro'));
  });
});
