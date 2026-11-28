import { describe, expect, it } from 'vitest';
import { siteReportAccess } from './siteReportAccess';

const OWNER = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const LIST = 'agency@example.com, Kris+Influencers@Example.com';

describe('siteReportAccess', () => {
  it('lets the owner in, listed or not', () => {
    expect(siteReportAccess(OWNER, 'a@example.com', OWNER, '')).toBe('owner');
    expect(siteReportAccess(OWNER, 'agency@example.com', OWNER, LIST)).toBe('owner');
  });

  it('lets anyone read a listed account, case and spaces ignored', () => {
    expect(siteReportAccess(OWNER, 'kris+influencers@example.com', undefined, LIST)).toBe('viewer');
    expect(siteReportAccess(OWNER, 'AGENCY@example.com', OTHER, LIST)).toBe('viewer');
  });

  it('keeps every other account private', () => {
    expect(siteReportAccess(OWNER, 'kris@example.com', undefined, LIST)).toBeNull();
    expect(siteReportAccess(OWNER, 'kris@example.com', OTHER, LIST)).toBeNull();
    expect(siteReportAccess(OWNER, 'kris@example.com', undefined, undefined)).toBeNull();
    expect(siteReportAccess(OWNER, 'kris@example.com', undefined, ' , ')).toBeNull();
  });
});
