/**
 * The client report as a print document.
 *
 * Same shape as SiteReportDocument: the default export reads the route and the
 * branding query, fetches the data and hands it to ClientReportView, which is
 * pure. The page has no login. The headless browser carries a signed token in
 * a cookie, and the same-origin fetch below sends it
 * (server/ee/routes/clientReport.ts).
 *
 * `ready` is true only when the data is in. A failed fetch leaves the flag off,
 * so the renderer fails the render instead of caching a blank PDF.
 */
import { useParams, useSearch } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import type { ClientReportData } from '@shared/ee/clientReport';
import { PrintDocumentFrame } from '@/print/PrintDocumentFrame';
import { parsePrintBranding, type PrintBranding } from '@/print/branding-context';
import { ClientCover } from './blocks/ClientCover';
import { ClientSiteSection } from './blocks/ClientSiteSection';

interface ClientReportViewProps {
  data: ClientReportData;
  branding: PrintBranding;
  /** Set by the document. A test renders the view without a frame. */
  ready?: boolean;
}

export function ClientReportView({ data, branding, ready = true }: ClientReportViewProps) {
  return (
    <PrintDocumentFrame
      branding={branding}
      ready={ready}
      title={`AI Visibility Report - ${data.clientName}`}
    >
      <ClientCover data={data} />
      {data.sites.length === 0 ? (
        <section className="print-avoid-break" style={{ padding: '40px' }}>
          <p style={{ fontSize: '14px', color: '#64748b' }}>
            No live sites in this client yet. Paused sites are left out of the report.
          </p>
        </section>
      ) : (
        data.sites.map((site) => <ClientSiteSection key={site.domainId} site={site} />)
      )}
    </PrintDocumentFrame>
  );
}

async function fetchReport(clientId: string): Promise<ClientReportData> {
  // Same origin on purpose: the cookie of the print token goes with it.
  const res = await fetch(`/api/ee/print/client-report/${encodeURIComponent(clientId)}`, {
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(`Client report data failed (${res.status})`);
  return (await res.json()) as ClientReportData;
}

export default function ClientReportDocument() {
  const { clientId } = useParams<{ clientId: string }>();
  const branding = parsePrintBranding(useSearch());
  const query = useQuery({
    queryKey: ['/api/ee/print/client-report', clientId],
    queryFn: () => fetchReport(clientId!),
    enabled: !!clientId,
    retry: false,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });

  if (!query.data) {
    // No data, no ready flag. The frame still names the document.
    return (
      <PrintDocumentFrame branding={branding} ready={false} title="AI Visibility Report">
        {query.isError && (
          <p style={{ padding: '40px', fontSize: '14px', color: '#64748b' }}>
            The report data could not be loaded.
          </p>
        )}
      </PrintDocumentFrame>
    );
  }
  return <ClientReportView data={query.data} branding={branding} ready />;
}
