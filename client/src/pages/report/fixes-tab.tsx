import { FixChecklist } from '@/components/fix-checklist';
import { ReportFixFiles } from '@/components/fix-files-section';
import { LockedSection } from '@/components/locked-section';
import { ScheduleSection } from '@/components/schedule-section';
import { useAuth } from '@/hooks/use-auth';
import { ANON_CHECKLIST_TEASER, DEFAULT_CHECKLIST_TEASER } from '@/lib/fix-checklist-lock';
import { hasFeature } from '@shared/plans';
import { checksOf, type ReportView } from './report-data';
import { PartCards } from './report-tabs';

interface LockedChecklistProps {
  isAuthenticated: boolean;
  buttonVariant?: 'default' | 'outline';
}

/** In place of the fixes, on Fixes and on Summary. */
export function LockedChecklist({ isAuthenticated, buttonVariant }: LockedChecklistProps) {
  return (
    <LockedSection
      sectionId="fixChecklist"
      title="Fix checklist"
      teaser={isAuthenticated ? DEFAULT_CHECKLIST_TEASER : ANON_CHECKLIST_TEASER}
      isAuthenticated={isAuthenticated}
      buttonVariant={buttonVariant}
    />
  );
}

/** The checklist, the files to put on the site, and the scans that check the result. */
export function FixesTab({ view }: { view: ReportView }) {
  const { report, scores, jobId, isAuthenticated, readOnly } = view;
  const { user } = useAuth();
  const isLocked = view.locked.has('fixChecklist');
  const canSchedule = isAuthenticated && hasFeature(user?.plan, 'monitoring.recurring');
  return (
    <PartCards>
      {isLocked ? (
        <LockedChecklist isAuthenticated={isAuthenticated} />
      ) : (
        <FixChecklist
          report={report}
          contentScoreData={scores.contentScore}
          crawlabilityReport={checksOf(report).crawlability_analysis ?? null}
        />
      )}
      {!readOnly && (
        <ReportFixFiles
          jobId={jobId}
          isAuthenticated={isAuthenticated}
          buttonVariant={isLocked ? 'outline' : 'default'}
        />
      )}
      {canSchedule ? (
        <ScheduleSection url={report.url} />
      ) : (
        <LockedSection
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
