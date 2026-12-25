/** The key of the GenReady cloud. The build can replace it. */
const CLOUD_SITE_KEY: string =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || '0x4AAAAAAB8wzCT2axbaBqkA';

/** The Turnstile site key of this copy. null: this copy has no CAPTCHA. */
export function readTurnstileSiteKey(): string | null {
  return CLOUD_SITE_KEY;
}
