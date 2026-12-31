import { FixChecklist } from '@/components/fix-checklist';
import { ReportFixFiles } from '@/components/fix-files-section';
import { LockedSection } from '@/components/locked-section';
import { ScheduleSection } from '@/components/schedule-section';
import { useAuth } from '@/hooks/use-auth';
import { hasFeature } from '@shared/plans';
import { checksOf, type ReportView } from './report-data';
import { PartCards } from './report-tabs';

/** The checklist, the files to put on the site, and the scans that check the result. */
export function FixesTab({ view, isOpen }: { view: ReportView; isOpen: boolean }) {
  const { report, scores, jobId, isAuthenticated, readOnly } = view;
  const { user } = useAuth();
  const canSchedule = isAuthenticated && hasFeature(user?.plan, 'monitoring.recurring');
  return (
    <PartCards>
      <FixChecklist
        report={report}
        contentScoreData={scores.contentScore}
        crawlabilityReport={checksOf(report).crawlability_analysis ?? null}
      />
      {!readOnly && <ReportFixFiles jobId={jobId} isAuthenticated={isAuthenticated} />}
      {canSchedule ? (
        <ScheduleSection url={report.url} />
      ) : (
        <LockedSection
          feature="report_fixes"
          isOpen={isOpen}
          testId="locked-section-monitoring"
          title="Monitor this page automatically"
          teaser="Schedule daily, weekly or monthly re-scans, get an email with the new score after each one, and keep your full score history."
          isAuthenticated={isAuthenticated}
          buttonVariant="outline"
        />
      )}
    </PartCards>
  );
}
