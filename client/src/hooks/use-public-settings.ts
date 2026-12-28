import { useQuery } from '@tanstack/react-query';

/** GET /api/public-settings. */
export interface PublicSettings {
  upgradeNudgeEnabled: boolean;
  /** true: a copy that someone runs on their own server. */
  selfHosted?: boolean;
  /** null: a self-hosted copy that could not read its database. */
  signupOpen?: boolean | null;
  /** Only in a self-hosted copy: true while nobody has an account. */
  firstAccount?: boolean;
  /** Only in a self-hosted copy: "Sign in with Google" has its keys. */
  googleSignIn?: boolean;
  /** Only in a self-hosted copy: the server can send email. */
  emailConfigured?: boolean;
  /** Only in a self-hosted copy: the server can make a picture of a page. */
  screenshotsConfigured?: boolean;
}

export function usePublicSettings({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<PublicSettings>({
    queryKey: ['/api/public-settings'],
    staleTime: 60_000,
    enabled,
  });
}
