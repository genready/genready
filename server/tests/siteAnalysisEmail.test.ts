import { beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn(async (_mail: any) => undefined) }));
vi.mock('../auth', () => ({ sendTransactionalEmail: send }));

import { NO_PAGE_SCANNED_MESSAGE } from '@shared/scanResult';
import {
  sendScheduledScanCompletedEmail,
  sendScheduledScanFailedEmail,
  sendSiteAnalysisCompletedEmail,
  sendSiteNotScannedEmail,
} from '../services/emailNotifications';

const payload = {
  to: 'owner@example.com',
  hostname: 'example.com',
  overall: 80,
  content: 78,
  crawlability: 82,
  domainId: 'd1',
  siteAnalysisId: 'sa1',
};
const mail = () => send.mock.calls[0][0];

beforeEach(() => send.mockClear());

describe('the email after a site analysis', () => {
  it.each([
    [1, '1 page could not be scanned.'],
    [3, '3 pages could not be scanned.'],
  ])('says that %i pages have no result', async (failedPages, text) => {
    await sendSiteAnalysisCompletedEmail({ ...payload, failedPages });
    expect(mail().html).toContain(text);
    expect(mail().text).toContain(text);
  });

  it('says nothing about failed pages when there are none', async () => {
    await sendSiteAnalysisCompletedEmail({ ...payload, failedPages: 0 });
    expect(mail().html + mail().text).not.toContain('could not be scanned');
  });

  it('gives the reason and no score when no page has a result', async () => {
    await sendSiteNotScannedEmail({
      to: payload.to,
      hostname: 'example.com',
      domainId: 'd1',
    });
    const { subject, html, text } = mail();
    expect(subject).toBe('We could not scan example.com');
    for (const body of [html, text]) {
      expect(body).toContain(NO_PAGE_SCANNED_MESSAGE);
      expect(body).toContain('/dashboard/domains/d1');
      expect(body).not.toMatch(/overall/i);
    }
  });
});

describe('the email after a scheduled scan', () => {
  it('shows the address as text', async () => {
    const url = 'https://example.com/?a=1&b=<b>"x"</b>';
    await sendScheduledScanCompletedEmail({
      to: payload.to,
      url,
      overall: 80,
      reportId: 'r1',
      scheduledScanId: 's1',
    });
    expect(mail().html).toContain(
      '<strong>https://example.com/?a=1&amp;b=&lt;b&gt;&quot;x&quot;&lt;/b&gt;</strong>',
    );
    expect(mail().text).toContain(url);
  });

  it('says that the scan failed, why, and links to the report', async () => {
    const url = 'https://example.com/?a=1&b=<b>"x"</b>';
    const reason = 'The site <img src=x> refused "us" & did not answer.';
    await sendScheduledScanFailedEmail({ to: payload.to, url, reason, reportId: 'r1' });
    const { subject, html, text } = mail();
    expect(subject).toBe(`Scheduled scan failed: ${url}`);
    expect(html).toContain('https://example.com/?a=1&amp;b=&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
    expect(html).toContain('The site &lt;img src=x&gt; refused &quot;us&quot; &amp; did not');
    expect(html).not.toMatch(/<img|<b>/);
    expect(text).toContain(reason);
    for (const body of [html, text]) {
      expect(body).toContain('/report/r1');
      expect(body).toContain('/scheduled-scans');
      expect(body).not.toMatch(/complete|finished|overall|scored|\u2014/i);
    }
  });
});
