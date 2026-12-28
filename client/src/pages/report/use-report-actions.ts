import { usePdfDownload } from '@/hooks/use-pdf-download';
import { useScanLauncher } from '@/hooks/use-scan-launcher';

/** What a reader can do with a page report: scan a page and download the PDF. */
export function useReportActions(jobId: string) {
  const scan = useScanLauncher('report');
  const pdf = usePdfDownload(`/api/report/${jobId}/pdf`, { reportId: jobId });
  return {
    scan,
    pdf: {
      downloading: pdf.downloading,
      press: () => {
        if (pdf.allowed()) void pdf.download();
      },
    },
  };
}

export type ReportActions = ReturnType<typeof useReportActions>;
