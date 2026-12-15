/** The countries that a profile can use: the ones that every engine can ask from. */
import { AI_ENGINES, DEFAULT_COUNTRY } from '../../../shared/aiTracking';
import { pool } from '../../db';
import { errorLabel } from './queue';
import { createCloroVendor } from './vendors/cloro';
import { VendorError, type AnswerVendor } from './vendors/types';

/** A person waits for the answer, and the server ends a request after 30 s. */
const TIMEOUT_MS = 10_000;

/** One for the process: it holds the lists for 24 hours. */
let vendor: AnswerVendor | null = null;

function getVendor(): AnswerVendor {
  vendor ??= createCloroVendor({
    apiKey: process.env.CLORO_API_KEY?.trim() ?? '',
    fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
  });
  return vendor;
}

/** Sorted. Null when the lists cannot be read. Never throws. */
export async function readCountries(): Promise<string[] | null> {
  try {
    const source = getVendor();
    const [first, ...others] = await Promise.all(AI_ENGINES.map((e) => source.countries(e)));
    const shared = first.filter((code) => others.every((list) => list.includes(code))).sort();
    // No country at all is a fault of the vendor. It must not refuse every save.
    if (shared.length > 0) return shared;
    console.error('[ai-tracking] the country list is empty');
  } catch (err) {
    const label = err instanceof VendorError ? err.kind : errorLabel(err);
    console.error(`[ai-tracking] the country list was not read: ${label}`);
  }
  return null;
}

async function isStoredCountry(domainId: string, country: string): Promise<boolean> {
  const { rows } = await pool.query<{ country: string | null }>(
    'SELECT country FROM ai_tracking_profiles WHERE domain_id = $1',
    [domainId],
  );
  return rows[0]?.country === country;
}

/** 'unknown': the list cannot be read, and the country is not the default or the stored one. */
export async function checkCountry(
  domainId: string,
  country: string,
): Promise<'ok' | 'unsupported' | 'unknown'> {
  const supported = await readCountries();
  if (supported) return supported.includes(country) ? 'ok' : 'unsupported';
  return country === DEFAULT_COUNTRY || (await isStoredCountry(domainId, country))
    ? 'ok'
    : 'unknown';
}

/** The country of a draft, or the default when it is not supported or cannot be checked. */
export async function supportedOrDefault(country: string): Promise<string> {
  return (await readCountries())?.includes(country) ? country : DEFAULT_COUNTRY;
}
