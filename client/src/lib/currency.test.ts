import { describe, it, expect, afterEach, vi } from 'vitest';
import { detectDisplayCurrency, formatMoney } from './currency';

/** Pretend the browser resolved a given locale. */
function withLocale(locale: string) {
  vi.spyOn(Intl, 'NumberFormat').mockReturnValue({
    resolvedOptions: () => ({ locale }),
  } as unknown as Intl.NumberFormat);
}

describe('formatMoney', () => {
  it('uses the euro sign for EUR', () => {
    expect(formatMoney(29, 'EUR')).toBe('€29');
  });

  it('uses the dollar sign for USD', () => {
    expect(formatMoney(99, 'USD')).toBe('$99');
  });

  it('puts a thousands separator in four-digit amounts, in both currencies', () => {
    expect(formatMoney(1990, 'USD')).toBe('$1,990');
    expect(formatMoney(7990, 'EUR')).toBe('€7,990');
    expect(formatMoney(1234.5, 'USD')).toBe('$1,234.50');
  });

  it('keeps two decimals for fractional amounts', () => {
    expect(formatMoney(20.5, 'USD')).toBe('$20.50');
  });
});

describe('detectDisplayCurrency', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows euro to a eurozone visitor', () => {
    withLocale('de-DE');
    expect(detectDisplayCurrency()).toBe('EUR');
  });

  // Polar bills non-euro EU members in euro rather than local currency, so a
  // Bulgarian visitor seeing "$29" would be reading the wrong price.
  it('shows euro to a non-euro EU visitor', () => {
    withLocale('bg-BG');
    expect(detectDisplayCurrency()).toBe('EUR');
  });

  it('shows dollars to a US visitor', () => {
    withLocale('en-US');
    expect(detectDisplayCurrency()).toBe('USD');
  });

  it('falls back to dollars for a locale with no region', () => {
    withLocale('en');
    expect(detectDisplayCurrency()).toBe('USD');
  });

  // A locale quirk must never break the pricing page.
  it('falls back to dollars when locale detection throws', () => {
    vi.spyOn(Intl, 'NumberFormat').mockImplementation(() => {
      throw new Error('Intl unavailable');
    });
    expect(detectDisplayCurrency()).toBe('USD');
  });
});
