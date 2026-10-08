import { describe, it, expect } from 'vitest';
import { reportOutcome } from './reportOutcome';

describe('reportOutcome', () => {
  it('ends a failed report with the first paragraph of its message', () => {
    expect(
      reportOutcome({
        status: 'failed',
        errorMessage: 'No readable content was found on this page.\n\n**What you can try:**\n• x',
      }),
    ).toEqual({
      kind: 'ended',
      code: 'ANALYSIS_FAILED',
      status: 'failed',
      message: 'No readable content was found on this page.',
    });
  });

  it('ends a cancelled report', () => {
    expect(reportOutcome({ status: 'cancelled' })).toMatchObject({
      kind: 'ended',
      code: 'ANALYSIS_CANCELLED',
    });
  });

  it('reports internal stages as analyzing, the documented value', () => {
    for (const status of ['processing', 'fetching', 'rendering']) {
      expect(reportOutcome({ status })).toEqual({ kind: 'pending', status: 'analyzing' });
    }
    expect(reportOutcome({ status: 'queued' })).toEqual({ kind: 'pending', status: 'queued' });
  });

  it('lets a complete report through', () => {
    expect(reportOutcome({ status: 'complete' })).toEqual({ kind: 'complete' });
  });
});
