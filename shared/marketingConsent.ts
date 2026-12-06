/**
 * Marketing consent (GDPR). One unchecked box on the sign-up form and the
 * Google button. The exact text the person agreed to is stored with the time.
 */
export const MARKETING_CONSENT_TEXT = 'Email me product news and offers from GenReady.';

/** The two columns that record consent. Both null means no consent. */
export interface MarketingConsentColumns {
  marketingConsentAt: Date | null;
  marketingConsentText: string | null;
}

/** The columns to store for a consent choice. `false` clears both. */
export function marketingConsentColumns(
  consent: boolean,
  now: Date = new Date(),
): MarketingConsentColumns {
  return consent
    ? { marketingConsentAt: now, marketingConsentText: MARKETING_CONSENT_TEXT }
    : { marketingConsentAt: null, marketingConsentText: null };
}

/**
 * A user as the client sees it: the consent time and text stay on the server,
 * the client gets a boolean.
 */
export function withMarketingConsentFlag<T extends object>(
  user: T & { marketingConsentAt?: Date | string | null; marketingConsentText?: string | null },
): Omit<T, 'marketingConsentAt' | 'marketingConsentText'> & { marketingConsent: boolean } {
  const { marketingConsentAt, marketingConsentText: _text, ...rest } = user;
  return { ...rest, marketingConsent: marketingConsentAt != null };
}
