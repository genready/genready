import { useQuery } from '@tanstack/react-query';

/** GET /api/public-settings. The last 3 fields are missing on an older server. */
export interface PublicSettings {
  upgradeNudgeEnabled: boolean;
  /** true: a copy that someone runs on their own server. */
  selfHosted?: boolean;
  signupOpen?: boolean;
  turnstileSiteKey?: string | null;
}

export function usePublicSettings() {
  return useQuery<PublicSettings>({
    queryKey: ['/api/public-settings'],
    staleTime: 60_000,
  });
}
