import { Download, Loader2 } from 'lucide-react';
import { DomainIdentityBar } from '@/components/domain-identity-bar';
import { ShareLinkButton } from '@/components/share-link-button';
import { Button } from '@/components/ui/button';
import { toDisplayUrl } from '@/lib/url-display';
import type { ReportView } from './report-data';
import type { ReportActions } from './use-report-actions';

interface ReportHeadProps {
  view: ReportView;
  pdf: ReportActions['pdf'];
}

/** The page that was scanned, when, and what a reader can do with the report. */
export function ReportHead({ view, pdf }: ReportHeadProps) {
  const { url, createdAt } = view.report;
  return (
    <DomainIdentityBar
      title={toDisplayUrl(url)}
      completedAt={createdAt ? String(createdAt) : null}
      actions={
        <div className="flex items-center gap-2 print:hidden">
          <ShareLinkButton label="Share" />
          {!view.readOnly && (
            <Button
              type="button"
              variant="outline"
              onClick={pdf.press}
              disabled={pdf.downloading}
              aria-label="Download PDF"
              data-testid="button-download-pdf"
            >
              {pdf.downloading ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Download aria-hidden />
              )}
              PDF
            </Button>
          )}
        </div>
      }
    />
  );
}
