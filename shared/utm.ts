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

/**
 * Launch sites whose ?ref= value counts as a source. Only names on this list are kept, so a
 * username or a referral token in a ref parameter is never stored. A value may also be the
 * site's domain (ref=uneed.best counts as uneed). Add a site when it starts to send traffic.
 */
export const REF_SOURCES = [
  'producthunt',
  'uneed',
  'microlaunch',
  'peerlist',
  'saashub',
  'alternativeto',
  'futurepedia',
  'theresanaiforthat',
  'indiehackers',
  'betalist',
] as const;

/** The list name for a ref value, or null. "Uneed", "uneed" and "uneed.best" all give "uneed". */
function refSource(value: string | null): string | null {
  const ref = value?.trim().toLowerCase() ?? '';
  if (ref.length > 50) return null;
  const name = ref.split('.')[0];
  return (REF_SOURCES as readonly string[]).includes(name) ? name : null;
}

/**
 * The campaign of a page address. Launch sites (Product Hunt, Uneed and
 * others) add ?ref=<site> to the link, and Product Hunt rejects utm tags in
 * its URL field. When the address has no utm_source, a ref value from
 * REF_SOURCES becomes the source, with the medium "referral" unless the link
 * sets one.
 */
export function campaignFromSearch(params: URLSearchParams): Utm {
  const utm = pickUtm(params);
  if (utm.utm_source) return utm;
  const source = refSource(params.get('ref'));
  if (!source) return utm;
  return { ...utm, utm_source: source, utm_medium: utm.utm_medium ?? 'referral' };
}
