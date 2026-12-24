import { useQuery } from '@tanstack/react-query';

/** GET /api/public-settings. The last 3 fields are missing on an older server. */
export interface PublicSettings {
  upgradeNudgeEnabled: boolean;
  /** true: a copy that someone runs on their own server. */
  selfHosted?: boolean;
  signupOpen?: boolean;
  turnstileSiteKey?: string | null;
}

/** The sign-in pages wait for this request, so it must always end. */
const REQUEST_LIMIT_MS = 5_000;

async function readPublicSettings(): Promise<PublicSettings> {
  const res = await fetch('/api/public-settings', {
    credentials: 'include',
    signal: AbortSignal.timeout(REQUEST_LIMIT_MS),
  });
  if (!res.ok) throw new Error(`Public settings: ${res.status}`);
  return res.json();
}

export function usePublicSettings() {
  return useQuery<PublicSettings>({
    queryKey: ['/api/public-settings'],
    queryFn: readPublicSettings,
    staleTime: 60_000,
    retry: false,
  });
}
