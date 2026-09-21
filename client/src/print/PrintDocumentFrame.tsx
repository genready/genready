/**
 * The page shell every print document renders inside. It owns the print CSS,
 * document.title (and therefore the PDF /Title), and the data-print-ready flag
 * the renderer waits on. No page or block may set any of those.
 */
import { useEffect, type ReactNode } from 'react';
import { PrintBrandingProvider, type PrintBranding } from './branding-context';

interface PrintDocumentFrameProps {
  branding: PrintBranding;
  /** True only when every query the document needs has settled. */
  ready: boolean;
  /** Document name, e.g. "AI Readiness Report - example.com". */
  title: string;
  children: ReactNode;
}

export function PrintDocumentFrame({ branding, ready, title, children }: PrintDocumentFrameProps) {
  // Chromium writes document.title into the PDF's /Title, so this is the only
  // place a document is named. A page setting its own title leaks whatever
  // that page happens to be branded as.
  useEffect(() => {
    const previous = document.title;
    document.title = `${branding.titlePrefix} - ${title}`;
    return () => {
      document.title = previous;
    };
  }, [branding.titlePrefix, title]);

  return (
    <PrintBrandingProvider branding={branding}>
      <style>{`
        /* Do NOT set a margin here. server/services/pdfRender.ts passes
           margins to page.pdf() and draws the running header and footer in
           those margin boxes. A margin declared in @page wins over the
           pdf() option, so content lays out edge to edge while the header
           still draws at the top - printing the brand name straight over
           the first heading on every page. Verified in Chromium:
           @page{margin:0} puts the header on top of the content; removing
           it restores the gap. */
        @page { size: A4; }
        @media print {
          .print-hide { display: none !important; }
          .print-section-break { page-break-before: always; break-before: page; }
          .print-avoid-break { page-break-inside: avoid; break-inside: avoid; }
          h1, h2, h3, h4 { page-break-after: avoid; break-after: avoid; }
          thead { display: table-header-group; }
          body { background: white !important; }
        }
      `}</style>
      <div
        className="print-mode bg-white w-full px-0 py-2"
        {...(ready ? { 'data-print-ready': 'true' } : {})}
      >
        {children}
      </div>
    </PrintBrandingProvider>
  );
}
