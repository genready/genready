import { selfHost } from './self-host';

/** The key of the GenReady cloud. The build can replace it. */
const CLOUD_SITE_KEY: string =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAB8wzCT2axbaBqkA';

/**
 * The Turnstile site key of this copy, known without a request. null: this copy
 * has no CAPTCHA. A self-hosted copy never uses the key of the cloud.
 */
export function readTurnstileSiteKey(): string | null {
  const own = selfHost();
  return own ? own.turnstileSiteKey : CLOUD_SITE_KEY;
}
