import { describe, it, expect } from 'vitest';
import { isSiteReportReady } from './use-site-report-data';

const settled = {
  analysisStatus: 'complete',
  analysisFetching: false,
  domainFetching: false,
  fixPlanFetching: false,
  issuesFetching: false,
  deltaFetching: false,
};

describe('isSiteReportReady', () => {
  it('is ready when the run is complete and every query has settled', () => {
    expect(isSiteReportReady(settled)).toBe(true);
  });

  it('is not ready while any query is still fetching', () => {
    expect(isSiteReportReady({ ...settled, fixPlanFetching: true })).toBe(false);
    expect(isSiteReportReady({ ...settled, issuesFetching: true })).toBe(false);
    expect(isSiteReportReady({ ...settled, domainFetching: true })).toBe(false);
    expect(isSiteReportReady({ ...settled, analysisFetching: true })).toBe(false);
    expect(isSiteReportReady({ ...settled, deltaFetching: true })).toBe(false);
  });

  it('is not ready for a run that is not complete', () => {
    expect(isSiteReportReady({ ...settled, analysisStatus: 'analyzing' })).toBe(false);
    expect(isSiteReportReady({ ...settled, analysisStatus: 'failed' })).toBe(false);
    expect(isSiteReportReady({ ...settled, analysisStatus: undefined })).toBe(false);
  });
});
