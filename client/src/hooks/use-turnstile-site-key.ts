import { readTurnstileSiteKey } from '@/lib/turnstile-site-key';

/** The Turnstile site key for the sign-in pages, known at once. null: this copy has no CAPTCHA. */
export function useTurnstileSiteKey(): string | null {
  return readTurnstileSiteKey();
}
