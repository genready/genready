/**
 * The PDF of a site report. An Agency account first says who the report is for
 * (DomainPdfDownloadDialog), a free account learns that it needs a paid plan,
 * and everyone else gets the file at once.
 */
import { useState } from 'react';
import { asksForClient } from '@/components/domain-pdf-download-dialog';
import { useAuth } from '@/hooks/use-auth';
import { usePdfDownload } from '@/hooks/use-pdf-download';
import type { Domain } from '@/lib/api-domains';

export function useSitePdf(domain: Domain, siteAnalysisId: string | undefined) {
  const { user } = useAuth();
  const pdf = usePdfDownload(`/api/site-analyses/${siteAnalysisId}/pdf`, {
    siteAnalysisId: siteAnalysisId ?? '',
  });
  const [dialogOpen, setDialogOpen] = useState(false);

  async function download() {
    if (siteAnalysisId) await pdf.download();
  }

  function press() {
    if (!pdf.allowed()) return;
    if (asksForClient(user, domain)) setDialogOpen(true);
    else void download();
  }

  return { press, download, downloading: pdf.downloading, dialogOpen, setDialogOpen };
}
