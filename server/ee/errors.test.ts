import { describe, it, expect } from 'vitest';
import { AGENCY_CODES, type AgencyCode } from '@shared/ee/agency';
import { AgencyError, agencyErrorAnswer } from './errors';

describe('agencyErrorAnswer', () => {
  it('returns null for an error that is not an AgencyError', () => {
    expect(agencyErrorAnswer(new Error('x'))).toBeNull();
    expect(agencyErrorAnswer(null)).toBeNull();
  });

  it('maps the status of each code', () => {
    const status = (code: AgencyCode) => agencyErrorAnswer(new AgencyError(code))?.status;
    expect(status('INVITE_NOT_FOUND')).toBe(404);
    expect(status('SITE_NOT_FOUND')).toBe(404);
    expect(status('INVITE_EMAIL_MISMATCH')).toBe(403);
    expect(status('OWNER_ONLY')).toBe(403);
    expect(status('TOO_MANY_ACTIVE')).toBe(400);
    expect(status('NO_FREE_SEAT')).toBe(409);
    expect(status('HAS_SITES')).toBe(409);
    expect(status('ALREADY_INVITED')).toBe(409);
  });

  it('tells the owner to cancel the open invite first', () => {
    expect(agencyErrorAnswer(new AgencyError('ALREADY_INVITED'))).toEqual({
      status: 409,
      code: 'ALREADY_INVITED',
      message: 'This email already has an open invite. Cancel it first.',
    });
  });

  it('has a plain message for every code, with no em dash and no brief', () => {
    for (const code of Object.values(AGENCY_CODES)) {
      const answer = agencyErrorAnswer(new AgencyError(code));
      expect(answer?.code).toBe(code);
      expect(answer?.message.length).toBeGreaterThan(10);
      expect(answer?.message).not.toContain('\u2014');
      expect(answer?.message.toLowerCase()).not.toContain('brief');
    }
  });
});
