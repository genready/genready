import { describe, expect, it } from 'vitest';
import { publicReportUrl } from './share-link-button';

describe('publicReportUrl', () => {
  it('drops the login-only /dashboard prefix from report and site links', () => {
    expect(publicReportUrl('https://genready.ai/dashboard/report/abc?x=1#top')).toBe(
      'https://genready.ai/report/abc?x=1#top',
    );
    expect(publicReportUrl('https://genready.ai/dashboard/domains/abc')).toBe(
      'https://genready.ai/domains/abc',
    );
  });

  it('leaves other links alone', () => {
    expect(publicReportUrl('https://genready.ai/report/abc')).toBe(
      'https://genready.ai/report/abc',
    );
    expect(publicReportUrl('https://genready.ai/dashboard/settings')).toBe(
      'https://genready.ai/dashboard/settings',
    );
  });
});
