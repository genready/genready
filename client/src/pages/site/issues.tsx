/** Issues and fixes: what to fix, the files to commit, and the trend. */
import { useMemo } from 'react';
import { DomainFixFilesCard } from '@/components/domain-fix-files-card';
import { DomainIssuesSection } from '@/components/domain-issues-section';
import { DomainIssuesTrend } from '@/components/domain-issues-trend';
import { HelpPanelProvider } from '@/components/ui/help-panel';
import type { SiteAnalysisSummary } from '@/lib/api-domains';
import { buildDomainHelpReportData } from '@/lib/help-report-data-domain';
import { useReportIssues } from './use-site';

interface IssuesPartProps {
  siteId: string;
  report: SiteAnalysisSummary;
  /** A person who reads a shared report: no re-scan and no files. */
  readOnly?: boolean;
}

export function IssuesPart({ siteId, report, readOnly = false }: IssuesPartProps) {
  const { issues, failed, reload } = useReportIssues(report);
  const help = useMemo(() => buildDomainHelpReportData(issues ?? []), [issues]);
  return (
    <HelpPanelProvider reportData={help}>
      <div className="space-y-8">
        <DomainIssuesSection
          issues={issues}
          failed={failed}
          onRetry={reload}
          domainId={siteId}
          readOnly={readOnly}
        />
        {!readOnly && <DomainFixFilesCard domainId={siteId} />}
        <DomainIssuesTrend
          domainId={siteId}
          watermark={report.completedAt ?? report.id}
          readOnly={readOnly}
        />
      </div>
    </HelpPanelProvider>
  );
}
