/** The campaign tags GenReady records. See docs/DISTRIBUTION-CHECKLIST.md "Attribution". */
export const UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
] as const;

export type UtmKey = (typeof UTM_KEYS)[number];
export type Utm = Partial<Record<UtmKey, string>>;

/** Longer values are not campaign names: they are dropped, not cut. */
export const UTM_MAX_LENGTH = 100;

/**
 * Keep only the known tags, as trimmed strings of at most UTM_MAX_LENGTH
 * characters. Accepts anything: a query object, a request body field, a
 * URLSearchParams, or garbage.
 */
export function pickUtm(source: unknown): Utm {
  const read =
    source instanceof URLSearchParams
      ? (key: string) => source.get(key)
      : source && typeof source === 'object'
        ? (key: string) => (source as Record<string, unknown>)[key]
        : () => undefined;
  const utm: Utm = {};
  for (const key of UTM_KEYS) {
    const value = read(key);
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed && trimmed.length <= UTM_MAX_LENGTH) utm[key] = trimmed;
  }
  return utm;
}
