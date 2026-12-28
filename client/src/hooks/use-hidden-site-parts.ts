/**
 * The parts of a site that the menu leaves out, because the server has them
 * switched off or the account has no access. The answers are those that the
 * sections of the parts load, so nothing loads twice and nothing here polls.
 */
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/hooks/use-auth';
import { aiBotsQuery, cloudflareConnectionsQuery, isCloudflareDisabled } from '@/hooks/use-ai-bots';
import {
  aiSnapshotQuery,
  aiVisibilityQuery,
  hasAiTracking,
  isUnavailable,
} from '@/hooks/use-ai-visibility';
import { isDisabled, searchConsoleConnectionsQuery } from '@/hooks/use-search-console';
import { useLastKnown } from '@/hooks/use-last-known';
import { aiBotAccess } from '@/lib/ai-bots';
import type { SitePart } from '@/lib/app-paths';
import { selfHost } from '@/lib/self-host';
import { SITE_PART_NAMES } from '@shared/siteParts';

/**
 * The parts have no page of their own yet: their address opens Overview. The
 * change that adds the pages deletes this constant and its two uses below.
 */
const PARTS_WITHOUT_A_PAGE: ReadonlySet<SitePart> | null = new Set(SITE_PART_NAMES);

export function useHiddenSiteParts(siteId: string | undefined): ReadonlySet<SitePart> {
  // Without a site it sends no request.
  const off = useSitePartsThatAreOff(PARTS_WITHOUT_A_PAGE ? undefined : siteId);
  return PARTS_WITHOUT_A_PAGE ?? off;
}

interface Question {
  queryKey: readonly unknown[];
  queryFn: () => Promise<unknown>;
  staleTime: number;
}

/** True when the answer says that the part is off. An unknown answer keeps the last one. */
function useIsOff(
  question: Question,
  enabled: boolean,
  saysOff: (error: unknown) => boolean,
): boolean {
  const { data, error } = useQuery({
    ...question,
    enabled,
    // A cached "off" stays an answer. The section of the part asks again.
    retryOnMount: false,
  });
  let answer: boolean | undefined;
  if (error) answer = saysOff(error);
  else if (data !== undefined) answer = false;
  return useLastKnown(answer) ?? false;
}

export function useSitePartsThatAreOff(siteId: string | undefined): ReadonlySet<SitePart> {
  const { user, isAdmin, account } = useAuth();
  // In a self-hosted copy each part says what is not set up, so all of them stay.
  const isCopy = selfHost() !== null;
  const ask = !!siteId && !isCopy;
  const id = siteId ?? '';
  const bots = aiBotAccess({ user, isAdmin, account });
  const tracks = hasAiTracking(user, isAdmin);

  const trackingOff = useIsOff(aiVisibilityQuery(id, '12w'), ask && tracks, isUnavailable);
  // Never ask here: this request starts the one free snapshot of the account. The
  // menu only reads the answer that the section got.
  const snapshotOff = useIsOff(aiSnapshotQuery(id), false, isUnavailable);
  const searchOff = useIsOff(searchConsoleConnectionsQuery, ask, isDisabled);
  const visitsOff = useIsOff(aiBotsQuery(id), ask && bots === 'full', isCloudflareDisabled);
  // Without the plan, the list of connections tells if the server has the feature.
  const upgradeOff = useIsOff(
    cloudflareConnectionsQuery,
    ask && bots === 'upgrade',
    isCloudflareDisabled,
  );

  if (isCopy) return new Set();
  const off: [SitePart, boolean][] = [
    ['visibility', tracks ? trackingOff : snapshotOff],
    ['search', searchOff],
    ['bots', bots === 'none' || (bots === 'full' ? visitsOff : upgradeOff)],
  ];
  return new Set(off.filter(([, isOff]) => isOff).map(([part]) => part));
}
