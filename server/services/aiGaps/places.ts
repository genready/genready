/** Pure rules that sort a cited URL into a place (phase 3b). */
import { PLATFORM_HOSTS } from '../../../shared/aiGaps';

const TWO_PART_SUFFIXES: ReadonlySet<string> = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'com.au',
  'co.jp',
  'co.nz',
  'com.br',
  'co.in',
  'co.za',
]);

/** A host key (`host:<platform>`) names a platform, not one URL. */
export const HOST_PREFIX = 'host:';

export const isHostKey = (placeKey: string): boolean => placeKey.startsWith(HOST_PREFIX);

/** Minimum letters in a label for a match by answer text. */
const MIN_TEXT_LABEL = 4;

function cleanHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
}

function lettersAndDigits(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Lower case, no `www.`, the last 2 labels, or 3 when the last 2 are a 2-part suffix. */
export function registrableHost(host: string): string {
  const labels = cleanHost(host).split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const suffix = labels.slice(-2).join('.');
  return labels.slice(TWO_PART_SUFFIXES.has(suffix) ? -3 : -2).join('.');
}

/** The platform host, or null. Only the root host of `medium.com` counts. */
export function platformOf(host: string): string | null {
  const clean = cleanHost(host);
  if (clean === 'medium.com') return clean;
  const registrable = registrableHost(clean);
  if (registrable === 'medium.com') return null;
  return PLATFORM_HOSTS.includes(registrable) ? registrable : null;
}

/** `host:<platform>` for a platform, else the URL. */
export function placeKeyOf(url: string, host: string): string {
  const platform = platformOf(host);
  return platform ? `host:${platform}` : url;
}

/** True for the site host and its subdomains. */
export function isOwnHost(host: string, siteHost: string): boolean {
  const clean = cleanHost(host);
  const site = cleanHost(siteHost);
  return clean === site || clean.endsWith(`.${site}`);
}

/**
 * True when a brand that the answer names owns the host.
 * Text: the label (first label of the registrable host) appears in an answer text as a
 * whole word, from 4 letters.
 * Entities: an entity equals the label or the registrable host without dots.
 */
export function ownSiteByText(
  host: string,
  answerTexts: readonly string[],
  entities: readonly string[],
): boolean {
  const registrable = registrableHost(host);
  const label = lettersAndDigits(registrable.split('.')[0] ?? '');
  if (!label) return false;
  const wholeHost = lettersAndDigits(registrable);
  const byEntity = entities.some((entity) => {
    const reduced = lettersAndDigits(entity);
    return reduced !== '' && (reduced === label || reduced === wholeHost);
  });
  if (byEntity) return true;
  if (label.length < MIN_TEXT_LABEL) return false;
  const pattern = labelPattern(label);
  return answerTexts.some((text) => pattern.test(text));
}

/**
 * The label as a whole word: its characters, with an optional space, dot or hyphen
 * between them, and no letter or digit before or after. "higgsfield" matches
 * "Higgs Field" and "higgsfield.ai", and "apple" never matches inside "pineapple".
 * A label that is also a plain word ("time") still matches that word: the rule
 * cannot tell, and the model check of the place decides.
 */
function labelPattern(label: string): RegExp {
  const chars = Array.from(label).map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<![\\p{L}\\p{N}])${chars.join('[\\s.\\-]?')}(?![\\p{L}\\p{N}])`, 'iu');
}
