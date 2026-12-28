import { describe, expect, it } from 'vitest';
import { publicReportUrl } from './share-link-button';

describe('publicReportUrl', () => {
  it('gives the public address of a page report, with its query', () => {
    expect(publicReportUrl('https://genready.ai/dashboard/report/abc?x=1#top')).toBe(
      'https://genready.ai/report/abc?x=1#top',
    );
    expect(publicReportUrl('https://genready.ai/dashboard/report/a?tab=fixes')).toBe(
      'https://genready.ai/report/a?tab=fixes',
    );
  });

  // The public page of a site has no parts, and a query of the app means nothing there.
  it.each(['', '/issues?x=1', '/bots?cf=connected', '/Pages/', '#issues-heading'])(
    'gives the one public address of a site for %s',
    (at) => {
      expect(publicReportUrl(`https://genready.ai/dashboard/domains/7${at}`)).toBe(
        'https://genready.ai/domains/7',
      );
    },
  );

  it('leaves other links alone', () => {
    for (const link of [
      'https://genready.ai/report/abc',
      'https://genready.ai/domains/7',
      'https://genready.ai/dashboard/settings',
    ]) {
      expect(publicReportUrl(link)).toBe(link);
    }
  });
});
