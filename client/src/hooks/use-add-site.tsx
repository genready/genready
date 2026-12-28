import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { AddDomainModal } from '@/components/add-domain-modal';
import { DomainUpgradePrompt } from '@/components/domain-upgrade-prompt';
import { useAuth } from '@/hooks/use-auth';
import { useDomainsList } from '@/hooks/use-domains';
import { useUsage } from '@/hooks/use-usage';
import { activeSiteCount, canAddSite } from '@/lib/add-domain-errors';
import { sitePath, siteScanPath } from '@/lib/app-paths';

/** "Add a site": the dialog, or the reason why the plan has no place for another site. */
export function useAddSite(): { addSite: () => void; dialogs: ReactNode } {
  const { data: usage } = useUsage();
  const { data } = useDomainsList();
  const trialEndsAt = useAuth().user?.trialEndsAt;
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<'add' | 'full' | null>(null);

  // A paused site holds no place, and an Agency trial counts at most 10 sites: as on the server.
  const hasPlace = canAddSite(usage?.plan, activeSiteCount(data?.domains), { trialEndsAt });

  function openNewSite(siteId: string, siteAnalysisId: string | null) {
    setOpen(null);
    navigate(siteAnalysisId ? siteScanPath(siteId, siteAnalysisId) : sitePath(siteId));
  }

  return {
    addSite: () => setOpen(hasPlace ? 'add' : 'full'),
    dialogs: (
      <>
        <AddDomainModal open={open === 'add'} onClose={() => setOpen(null)} onAdded={openNewSite} />
        <DomainUpgradePrompt
          open={open === 'full'}
          onOpenChange={(isOpen) => setOpen(isOpen ? 'full' : null)}
          plan={usage?.plan}
          trialEndsAt={trialEndsAt}
        />
      </>
    ),
  };
}
