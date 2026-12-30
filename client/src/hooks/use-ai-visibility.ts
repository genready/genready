/**
 * TanStack Query hooks for the AI visibility routes (server/routes/aiVisibility.ts).
 *
 * A 404 hides the section: the code AI_TRACKING_DISABLED when the switch is off
 * on the server, NOT_FOUND when the server has no vendor key. The server counts
 * every request in one limit per user (120 in 15 minutes), so nothing here polls
 * more than once a minute. React Query stops each interval while the page is hidden.
 */
import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasFeature } from '@shared/plans';
import { ApiError, apiRequest } from '@/lib/queryClient';
import type {
  AiVisibilityOverview,
  AnswerView,
  OverviewRange,
  ProfileSaveBody,
  ProfileSaveResult,
  ProfileView,
  SetupDraft,
  SetupSource,
  SnapshotView,
} from '@shared/aiVisibilityTypes';

const STALE_MS = 5 * 60 * 1000;
export const POLL_MS = 60 * 1000;

export const aiVisibilityKeys = {
  overviews: (domainId: string) => ['ai-visibility', domainId, 'overview'] as const,
  overview: (domainId: string, range: OverviewRange) =>
    ['ai-visibility', domainId, 'overview', range] as const,
  profile: (domainId: string) => ['ai-visibility', domainId, 'profile'] as const,
  answer: (domainId: string, runId: string | null) =>
    ['ai-visibility', domainId, 'answer', runId] as const,
  snapshot: (domainId: string) => ['ai-visibility', domainId, 'snapshot'] as const,
  setupSource: (domainId: string) => ['ai-visibility', domainId, 'setup-source'] as const,
  gaps: (domainId: string) => ['ai-visibility', domainId, 'gaps'] as const,
  brief: (domainId: string, briefId: string | null) =>
    ['ai-visibility', domainId, 'brief', briefId] as const,
  countries: ['ai-visibility', 'countries'] as const,
};

export async function readData<T>(res: Response): Promise<T> {
  return ((await res.json()) as { data: T }).data;
}

export async function getData<T>(url: string): Promise<T> {
  return readData<T>(await apiRequest(url, 'GET'));
}

/** The code of an API error. Undefined for an error without one, such as a lost connection. */
export function apiErrorCode(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined;
  const { error, code } = err.body;
  return code ?? (typeof error === 'object' ? error?.code : undefined);
}

/** Switched off, or not configured on this server: show no section. */
export function isUnavailable(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

/** The plan tracks AI answers. Without it, the account has the free snapshot only. */
export function hasAiTracking(user: { plan?: string } | null | undefined, isAdmin: boolean) {
  return isAdmin || hasFeature(user?.plan ?? null, 'tracking.citations');
}

export function isPlanRequired(err: unknown): boolean {
  return apiErrorCode(err) === 'PLAN_REQUIRED';
}

function hasOpenRun(view: ProfileView): boolean {
  return view.prompts.some((p) => Object.values(p.latest).some((run) => run?.result === 'pending'));
}

const profileQuery = (domainId: string) => ({
  queryKey: aiVisibilityKeys.profile(domainId),
  queryFn: () => getData<ProfileView>(`/api/domains/${domainId}/ai-visibility/prompts`),
  staleTime: STALE_MS,
});

/** Of the cached prompts: this never sends a request. Undefined while nothing is cached. */
function useHasOpenRun(domainId: string): boolean | undefined {
  return useQuery({ ...profileQuery(domainId), enabled: false, select: hasOpenRun }).data;
}

/**
 * True while the server changes the overview by itself: a draft starts when there
 * is capacity, and each new answer changes the week.
 */
function isMoving(
  overview: AiVisibilityOverview | undefined,
  openRun: boolean | undefined,
): boolean {
  if (openRun) return true;
  if (!overview) return false;
  if (overview.progress) return true;
  if (overview.state === 'draft') return true;
  // The prompts did not load (yet), so nothing says that the first answers are complete.
  return openRun === undefined && overview.state === 'active' && overview.latestWeek === null;
}

export const aiVisibilityQuery = (domainId: string, range: OverviewRange) => ({
  queryKey: aiVisibilityKeys.overview(domainId, range),
  queryFn: () =>
    getData<AiVisibilityOverview>(`/api/domains/${domainId}/ai-visibility?range=${range}`),
  staleTime: STALE_MS,
});

export function useAiVisibility(domainId: string, range: OverviewRange, enabled: boolean) {
  const openRun = useHasOpenRun(domainId);
  return useQuery({
    ...aiVisibilityQuery(domainId, range),
    enabled,
    refetchInterval: (query) => (isMoving(query.state.data, openRun) ? POLL_MS : false),
    // The old range stays on screen while the new one loads, never another domain.
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[1] === domainId ? prev : undefined),
  });
}

/** What the setup reads. Loaded once for each open of step 1: a scan can finish in between. */
export function useSetupSource(domainId: string) {
  return useQuery({
    queryKey: aiVisibilityKeys.setupSource(domainId),
    queryFn: () => getData<SetupSource>(`/api/domains/${domainId}/ai-visibility/setup-source`),
    staleTime: 0,
  });
}

export function useAiProfile(domainId: string, enabled: boolean) {
  return useQuery({
    ...profileQuery(domainId),
    enabled,
    refetchInterval: ({ state: { data } }) => (data && hasOpenRun(data) ? POLL_MS : false),
  });
}

/**
 * Keeps the overview and the prompts in step when the server moves on. Use it
 * once, in the section.
 */
export function useTrackingProgress(
  domainId: string,
  state: AiVisibilityOverview['state'] | undefined,
): void {
  const qc = useQueryClient();
  const openRun = useHasOpenRun(domainId);

  // A start makes the first runs, and prompts cached before it do not have them.
  const lastState = useRef(state);
  useEffect(() => {
    const started = lastState.current === 'draft' && state === 'active';
    lastState.current = state;
    if (!started) return;
    // Not again when the table that this change shows is loading them already.
    void qc.invalidateQueries(
      { queryKey: aiVisibilityKeys.profile(domainId) },
      { cancelRefetch: false },
    );
  }, [state, domainId, qc]);

  // The polling stops with the last open run, but the server writes the week a
  // moment after the answers. One more load, a minute later, gets the final week.
  const weekIsDue = useRef(false);
  useEffect(() => {
    if (openRun) weekIsDue.current = true;
    if (openRun !== false || !weekIsDue.current) return;
    const timer = setTimeout(() => {
      weekIsDue.current = false;
      void qc.invalidateQueries({ queryKey: aiVisibilityKeys.overviews(domainId) });
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [openRun, domainId, qc]);
}

/** A null run id loads nothing. A finished answer does not change. */
export function useAiAnswer(domainId: string, runId: string | null) {
  return useQuery({
    queryKey: aiVisibilityKeys.answer(domainId, runId),
    queryFn: () => getData<AnswerView>(`/api/domains/${domainId}/ai-visibility/answers/${runId}`),
    enabled: runId !== null,
    staleTime: STALE_MS,
  });
}

/** Free plans only. */
export const aiSnapshotQuery = (domainId: string) => ({
  queryKey: aiVisibilityKeys.snapshot(domainId),
  queryFn: () => getData<SnapshotView>(`/api/domains/${domainId}/ai-visibility/snapshot`),
  staleTime: STALE_MS,
});

export function useAiSnapshot(domainId: string, enabled: boolean) {
  return useQuery({
    ...aiSnapshotQuery(domainId),
    enabled,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'running' ? POLL_MS : false;
    },
  });
}

export function useAiCountries(enabled: boolean) {
  return useQuery({
    queryKey: aiVisibilityKeys.countries,
    queryFn: () => getData<string[]>('/api/ai-visibility/countries'),
    enabled,
    staleTime: 60 * 60 * 1000,
  });
}

/**
 * The prompt suggestions. The server can take 2 minutes or more and allows 5
 * requests an hour, so there is no time limit here and no retry.
 */
export function useSetupDraft(domainId: string) {
  return useMutation({
    mutationFn: async (useSearchConsole: boolean) =>
      readData<SetupDraft>(
        await apiRequest(`/api/domains/${domainId}/ai-visibility/setup`, 'POST', {
          useSearchConsole,
        }),
      ),
    retry: false,
  });
}

export function useSaveProfile(domainId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: ProfileSaveBody) =>
      readData<ProfileSaveResult>(
        await apiRequest(`/api/domains/${domainId}/ai-visibility/profile`, 'PUT', body),
      ),
    retry: false,
    // Returned, so the save ends only when the section shows the new state.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: aiVisibilityKeys.overviews(domainId) }),
        qc.invalidateQueries({ queryKey: aiVisibilityKeys.profile(domainId) }),
      ]),
  });
}
