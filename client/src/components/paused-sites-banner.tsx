import { PauseCircle } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { useDomainsList } from '@/hooks/use-domains';
import { useSiteLimit } from '@/hooks/use-site-limit';
import { PickSitesDialog } from './billing/pick-sites-dialog';
import type { PickerSite } from './billing/site-picker';
import { CloudOnly } from '@/components/cloud-only';

const KEEP_DATA = 'Paused sites keep their data, but GenReady does not track or check them.';
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** On the sites page: how many sites the plan runs and how many are paused. */
export function PausedSitesBanner({ sites }: { sites: PickerSite[] }) {
  const paused = sites.filter((s) => s.pausedAt).length;
  const { limit, pausedCount } = useSiteLimit(paused > 0);
  if (paused === 0 || limit === null || pausedCount === 0) return null;

  return (
    <CloudOnly>
      <Alert
        variant="warning"
        role="status"
        className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3"
      >
        <PauseCircle className="h-5 w-5" aria-hidden />
        <p className="min-w-[12rem] flex-1 text-sm" data-testid="paused-sites-banner">
          Your plan has {plural(limit, 'site', 'sites')}.{' '}
          {pausedCount === 1 ? '1 site is paused.' : `${pausedCount} sites are paused.`} {KEEP_DATA}
        </p>
        <PickSitesDialog sites={sites} limit={limit} triggerClassName="bg-white" />
      </Alert>
    </CloudOnly>
  );
}

/** On the site dashboard of a paused site. Render it only for a paused site. */
export function PausedSiteNotice() {
  const { data } = useDomainsList();
  const { limit } = useSiteLimit(true);
  const sites = data?.domains ?? [];

  return (
    <CloudOnly>
      <Alert
        variant="warning"
        role="status"
        className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3"
      >
        <PauseCircle className="h-5 w-5" aria-hidden />
        <div className="min-w-[12rem] flex-1 text-sm">
          <div className="font-semibold">This site is paused.</div>
          <div className="mt-0.5">{KEEP_DATA}</div>
        </div>
        {limit !== null && sites.length > 0 && (
          <PickSitesDialog sites={sites} limit={limit} triggerClassName="bg-white" />
        )}
      </Alert>
    </CloudOnly>
  );
}
