import { describe, it, expect } from 'vitest';
import {
  formatArchiveConfirmationCopy,
  formatResetConfirmationCopy,
  formatResetResultCopy,
  classifyResetFailure,
  type AdminDomainSummary,
} from './api-admin-domains';
import { ApiError } from '@/lib/queryClient';

const domain: AdminDomainSummary = {
  id: 'd1',
  hostname: 'hdrobots.com',
  verificationStatus: 'verified',
  ownerEmail: 'owner@example.com',
  archivedAt: null,
  analysisCount: 5,
  latestAnalysisStatus: 'paused',
  latestAnalysisCreatedAt: '2026-04-10T00:00:00.000Z',
};

describe('formatResetConfirmationCopy', () => {
  it('names the domain and states the analysis count', () => {
    const copy = formatResetConfirmationCopy(domain);
    expect(copy).toContain('hdrobots.com');
    expect(copy).toContain('5 analysis runs');
  });

  it('uses singular phrasing for exactly one analysis', () => {
    const copy = formatResetConfirmationCopy({ ...domain, analysisCount: 1 });
    expect(copy).toContain('1 analysis run');
    expect(copy).not.toContain('1 analysis runs');
  });

  it('mentions the frequency-gate side effect and report orphaning', () => {
    const copy = formatResetConfirmationCopy(domain);
    expect(copy).toContain('frequency limit');
    expect(copy).toContain('not deleted');
  });

  it('never contains an em dash (repo convention: hyphens only)', () => {
    // Unicode escape, not a literal em dash: the repo's pre-commit hook
    // rewrites literal em dashes to hyphens on staged files, which would
    // silently turn a literal-character assertion into "not.toContain('-')"
    // and always fail against this copy (it legitimately contains hyphens).
    expect(formatResetConfirmationCopy(domain)).not.toContain('\u2014');
  });
});

describe('formatResetResultCopy', () => {
  it('reports the real analysis and page counts', () => {
    const copy = formatResetResultCopy({
      message: 'ignored',
      analysesDeleted: 5,
      pagesDeleted: 2015,
    });
    expect(copy).toContain('5 analysis runs');
    expect(copy).toContain('2015 page rows');
  });

  it('uses singular phrasing for exactly one of each', () => {
    const copy = formatResetResultCopy({ message: 'x', analysesDeleted: 1, pagesDeleted: 1 });
    expect(copy).toContain('1 analysis run');
    expect(copy).toContain('1 page row');
  });

  it('reports a distinct message when there was nothing to reset', () => {
    const copy = formatResetResultCopy({ message: 'x', analysesDeleted: 0, pagesDeleted: 0 });
    expect(copy).toBe('No analyses existed for this domain - nothing to reset.');
  });
});

describe('classifyResetFailure', () => {
  it('recognizes the in-progress refusal and carries the status through', () => {
    const err = new ApiError(
      409,
      {
        message: 'Cannot reset: an analysis is currently "analyzing". Pause it first, then reset.',
        reason: 'analysis_in_progress',
        status: 'analyzing',
      },
      'Cannot reset: an analysis is currently "analyzing". Pause it first, then reset.',
    );
    const result = classifyResetFailure(err);
    expect(result.reason).toBe('analysis_in_progress');
    expect(result.status).toBe('analyzing');
    expect(result.message).toContain('analyzing');
  });

  it('falls back to unknown with the server message for anything else', () => {
    const err = new ApiError(404, { message: 'Domain not found' }, 'Domain not found');
    expect(classifyResetFailure(err)).toEqual({ reason: 'unknown', message: 'Domain not found' });
  });

  it('supplies a default message for non-ApiError throws', () => {
    expect(classifyResetFailure(undefined)).toEqual({
      reason: 'unknown',
      message: 'Failed to reset analyses. Please try again.',
    });
  });
});

describe('formatArchiveConfirmationCopy', () => {
  it('names the site and the account it leaves', () => {
    const copy = formatArchiveConfirmationCopy(domain);
    expect(copy).toContain('hdrobots.com');
    expect(copy).toContain('owner@example.com');
    expect(copy).toContain('stay in the database');
  });

  it('never contains an em dash', () => {
    // Built from the char code: the pre-commit hook rewrites literal em dashes.
    expect(formatArchiveConfirmationCopy(domain)).not.toContain(String.fromCharCode(0x2014));
  });
});
