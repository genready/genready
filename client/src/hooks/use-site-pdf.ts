/**
 * The PDF of a site report. An Agency account first says who the report is for
 * (DomainPdfDownloadDialog), a free account learns that it needs a paid plan,
 * and everyone else gets the file at once.
 */
import { createElement, useState } from 'react';
import { useLocation } from 'wouter';
import { hasFeature } from '@shared/plans';
import { asksForClient } from '@/components/domain-pdf-download-dialog';
import { ToastAction, type ToastActionElement } from '@/components/ui/toast';
import { useAuth } from '@/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';
import { trackEvent } from '@/lib/analytics';
import type { Domain } from '@/lib/api-domains';

/** Hands the PDF to the browser, with the file name that the server gives. */
async function savePdf(siteAnalysisId: string): Promise<void> {
  const res = await fetch(`/api/site-analyses/${siteAnalysisId}/pdf`, { credentials: 'include' });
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

export function useSitePdf(domain: Domain, siteAnalysisId: string | undefined) {
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [downloading, setDownloading] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const canExport = isAdmin || hasFeature(user?.plan ?? null, 'report.pdfExport');

  async function download() {
    if (!siteAnalysisId) return;
    setDownloading(true);
    try {
      await savePdf(siteAnalysisId);
      trackEvent('pdf_downloaded', { siteAnalysisId });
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

  function press() {
    if (!canExport) {
      toast({
        title: 'PDF export is a Pro feature',
        description: 'Upgrade to a paid plan to download branded PDF reports.',
        action: seePlansAction(() => setLocation('/pricing')),
      });
      return;
    }
    if (asksForClient(user, domain)) setDialogOpen(true);
    else void download();
  }

  return { press, download, downloading, dialogOpen, setDialogOpen };
}
