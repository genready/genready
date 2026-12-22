// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import {
  buttonByName,
  cleanup,
  click,
  pageText,
  render,
  settle,
} from '@/components/search-console/test-utils';

const toast = vi.fn();
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

const { ClientReportButton } = await import('./client-report-button');

const URL_PATH = '/api/ee/clients/11111111-1111-4111-8111-111111111111/report.pdf';

function pdfReply(filename = 'acme-client-report-northwind-2026-12-22.pdf') {
  return new Response(new Blob(['%PDF-1.4']), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
const jsonReply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let downloads: { href: string; name: string }[] = [];

beforeEach(() => {
  downloads = [];
  URL.createObjectURL = vi.fn(() => 'blob:report');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ href: this.href, name: this.download });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toast.mockClear();
});

describe('ClientReportButton', () => {
  it('downloads the PDF with the file name of the server', async () => {
    const fetchMock = vi.fn(async () => pdfReply());
    vi.stubGlobal('fetch', fetchMock);
    await render(<ClientReportButton path={URL_PATH} label="Download report" />);
    await click(buttonByName('Download report'));
    expect(fetchMock).toHaveBeenCalledWith(URL_PATH, { credentials: 'include' });
    expect(downloads).toEqual([
      { href: 'blob:report', name: 'acme-client-report-northwind-2026-12-22.pdf' },
    ]);
    expect(toast).not.toHaveBeenCalled();
    expect(buttonByName('Download report')?.disabled).toBe(false);
  });

  it('shows a busy state while the PDF renders and blocks a second click', async () => {
    let finish: (r: Response) => void = () => {};
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (finish = r)));
    vi.stubGlobal('fetch', fetchMock);
    await render(<ClientReportButton path={URL_PATH} label="Download report" />);
    await click(buttonByName('Download report'));
    expect(pageText()).toContain('Preparing the report');
    const busy = buttonByName(/Preparing the report/);
    expect(busy?.disabled).toBe(true);
    expect(busy?.getAttribute('aria-busy')).toBe('true');
    await click(busy);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => finish(pdfReply()));
    await settle();
    expect(buttonByName('Download report')?.disabled).toBe(false);
  });

  it('shows the message of the server when the limit is reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonReply(429, {
          message: 'PDF export limit reached (10 per hour). Please try again later.',
        }),
      ),
    );
    await render(<ClientReportButton path={URL_PATH} label="Download report" />);
    await click(buttonByName('Download report'));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'We could not make the report',
        description: 'PDF export limit reached (10 per hour). Please try again later.',
        variant: 'destructive',
      }),
    );
    expect(downloads).toEqual([]);
    expect(buttonByName('Download report')?.disabled).toBe(false);
  });

  it('shows the message of a render failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonReply(500, {
          code: 'PDF_FAILED',
          message: 'Failed to generate PDF. Please try again.',
        }),
      ),
    );
    await render(<ClientReportButton path={URL_PATH} label="Download report" />);
    await click(buttonByName('Download report'));
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ description: 'Failed to generate PDF. Please try again.' }),
    );
  });

  it('uses a fixed line when the answer has no message, and when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 502 })),
    );
    await render(<ClientReportButton path={URL_PATH} label="Download report" />);
    await click(buttonByName('Download report'));
    expect(toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: 'Try again in a moment.' }),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('offline'))),
    );
    await click(buttonByName('Download report'));
    expect(toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: 'Try again in a moment.' }),
    );
  });

  it('can be switched off', async () => {
    vi.stubGlobal('fetch', vi.fn());
    await render(<ClientReportButton path={URL_PATH} label="Download report" disabled />);
    expect(buttonByName('Download report')?.disabled).toBe(true);
  });
});
