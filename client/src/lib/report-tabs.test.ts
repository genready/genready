import { describe, expect, it } from 'vitest';
import { REPORT_TABS, reportTabFrom, withReportTab } from './report-tabs';

describe('reportTabFrom', () => {
  it('reads every tab from the address', () => {
    for (const { id } of REPORT_TABS) expect(reportTabFrom(`?tab=${id}`)).toBe(id);
    expect(reportTabFrom('?utm_source=mail&tab=fixes')).toBe('fixes');
  });

  it('opens Summary for an unknown tab and without a tab', () => {
    expect(reportTabFrom('?tab=nope')).toBe('summary');
    expect(reportTabFrom('?tab=')).toBe('summary');
    expect(reportTabFrom('?tab=toString')).toBe('summary');
    expect(reportTabFrom('')).toBe('summary');
  });
});

describe('withReportTab', () => {
  it('leaves the address of Summary without a tab', () => {
    expect(withReportTab('/report/a', '?x=1&tab=fixes', 'summary')).toBe('/report/a?x=1');
    expect(withReportTab('/report/a', '?tab=fixes', 'summary')).toBe('/report/a');
    expect(withReportTab('/report/a', '', 'summary')).toBe('/report/a');
  });

  it('names one tab', () => {
    expect(withReportTab('/report/a', '', 'history')).toBe('/report/a?tab=history');
    expect(withReportTab('/report/a', '?tab=fixes&x=1', 'content')).toBe(
      '/report/a?x=1&tab=content',
    );
  });

  // URLSearchParams writes "+" for "%20", so the rest of the query is not parsed.
  it('keeps the rest of the query as it was written', () => {
    expect(withReportTab('/report/a', '?q=a%20b%26tab%3Dx&tabs=2&flag', 'fixes')).toBe(
      '/report/a?q=a%20b%26tab%3Dx&tabs=2&flag&tab=fixes',
    );
  });
});
