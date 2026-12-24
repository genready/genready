import { usePublicSettings } from './use-public-settings';

/** The key of the GenReady cloud. It also works when the server sends no key. */
const CLOUD_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAB8wzCT2axbaBqkA';

/**
 * The Turnstile site key for the sign-in pages. null: this copy has no CAPTCHA.
 * undefined: the server has not answered yet, so load nothing and send nothing.
 * A request that fails gives the key of the cloud, so the cloud always has its
 * CAPTCHA.
 */
export function useTurnstileSiteKey(): string | null | undefined {
  const { data, isPending } = usePublicSettings();
  if (isPending) return undefined;
  if (data?.selfHosted) return data.turnstileSiteKey ?? null;
  return data?.turnstileSiteKey || CLOUD_SITE_KEY;
}
