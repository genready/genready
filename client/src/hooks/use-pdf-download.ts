/** A report as a PDF file, for a page report and for a site report. */
import { createElement, useState } from 'react';
import { useLocation } from 'wouter';
import { hasFeature } from '@shared/plans';
import { ToastAction, type ToastActionElement } from '@/components/ui/toast';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { trackEvent } from '@/lib/analytics';

/** Hands the PDF to the browser, with the file name that the server gives. */
async function savePdf(path: string): Promise<void> {
  const res = await fetch(path, { credentials: 'include' });
  if (!res.ok) throw new Error(`PDF generation failed (${res.status})`);
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const filename = disposition.match(/filename="?([^";]+)"?/)?.[1] ?? 'report.pdf';
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

function seePlansAction(onClick: () => void): ToastActionElement {
  const button = createElement(ToastAction, { altText: 'See plans', onClick }, 'See plans');
  // The type of the toast names the component and not its props. JSX hides that, this does not.
  return button as unknown as ToastActionElement;
}

/** `details` goes with the event that counts a download. */
export function usePdfDownload(path: string, details: Record<string, string>) {
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [downloading, setDownloading] = useState(false);

  /** False when the plan has no PDF. A message then says so. */
  function allowed(): boolean {
    if (isAdmin || hasFeature(user?.plan ?? null, 'report.pdfExport')) return true;
    toast({
      title: 'PDF export is a Pro feature',
      description: 'Upgrade to a paid plan to download branded PDF reports.',
      action: seePlansAction(() => setLocation('/pricing')),
    });
    return false;
  }

  async function download(): Promise<void> {
    setDownloading(true);
    try {
      await savePdf(path);
      trackEvent('pdf_downloaded', details);
    } catch {
      toast({
        title: 'PDF export failed',
        description: 'Please try again in a moment.',
        variant: 'destructive',
      });
    } finally {
      setDownloading(false);
    }
  }

  return { allowed, download, downloading };
}
