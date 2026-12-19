/**
 * Which currency to show prices in.
 *
 * Polar carries the same number in both currencies - EUR 29 and USD 29 are
 * separate price points, not a conversion - and picks by the customer's
 * location at checkout. Showing "$29" to someone who will be charged EUR 29 is
 * simply the wrong price on the page.
 *
 * This is a best-effort guess from the browser: Polar decides for real at
 * checkout, and the two can disagree (a traveller, a VPN). The pricing page
 * therefore also states that billing is in local currency, so the page stays
 * honest even when the guess is wrong.
 */

export type DisplayCurrency = 'EUR' | 'USD';

/** Countries Polar bills in euro. */
const EUR_REGIONS = new Set([
  'AD',
  'AT',
  'BE',
  'CY',
  'DE',
  'EE',
  'ES',
  'FI',
  'FR',
  'GR',
  'HR',
  'IE',
  'IT',
  'LT',
  'LU',
  'LV',
  'MC',
  'ME',
  'MT',
  'NL',
  'PT',
  'SI',
  'SK',
  'SM',
  'VA',
  // Non-euro EU members: Polar bills these in euro rather than local currency.
  'BG',
  'CZ',
  'DK',
  'HU',
  'PL',
  'RO',
  'SE',
]);

export const CURRENCY_SYMBOL: Record<DisplayCurrency, string> = {
  EUR: '€',
  USD: '$',
};

function regionFromLocale(locale: string | undefined): string | undefined {
  if (!locale) return undefined;
  // "bg-BG" -> "BG", "en-US" -> "US", "de" -> undefined
  const parts = locale.split('-');
  const region = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return region && region.length === 2 ? region.toUpperCase() : undefined;
}

/**
 * Callers must invoke this from an effect, never during render: prerendering
 * runs in Node, where the resolved locale is the build machine's and would be
 * baked into the HTML for every visitor.
 */
export function detectDisplayCurrency(): DisplayCurrency {
  try {
    const region =
      regionFromLocale(Intl.NumberFormat().resolvedOptions().locale) ??
      regionFromLocale(typeof navigator === 'undefined' ? undefined : navigator.language);

    return region && EUR_REGIONS.has(region) ? 'EUR' : 'USD';
  } catch {
    // Never let a locale quirk break the pricing page.
    return 'USD';
  }
}

export function formatMoney(amount: number, currency: DisplayCurrency): string {
  const symbol = CURRENCY_SYMBOL[currency];
  // en-US grouping on purpose: it does not depend on the visitor's locale, so
  // the server HTML and the first client render match.
  const digits = amount % 1 === 0 ? 0 : 2;
  const text = amount.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${symbol}${text}`;
}
