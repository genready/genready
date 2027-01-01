import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { Reader, type Response } from 'mmdb-lib';
import { isPrivateIP } from './ipSafety';
import { errorKind } from './logSafeError';

/**
 * A list of address blocks with their countries, from the regional registries.
 * No address leaves the server. The admin page names the source (NRO), as its
 * license asks for.
 */
const LIST = '@ip-location-db/geo-whois-asn-country-mmdb/geo-whois-asn-country.mmdb';

type Countries = Reader<Response & { country_code?: string }>;
let countries: Countries | null | undefined;

/** The first question reads the file: 8 MB, about 10 ms. */
function list(): Countries | null {
  if (countries !== undefined) return countries;
  try {
    countries = new Reader(readFileSync(createRequire(import.meta.url).resolve(LIST)));
  } catch (error) {
    console.error(`The list of countries is not readable: ${errorKind(error)}`);
    countries = null;
  }
  return countries;
}

/** The country of an address (ISO 3166, two letters). A shortened address is enough. */
export function countryOf(ip: string | null): string | null {
  if (!ip || !isIP(ip) || isPrivateIP(ip)) return null;
  return list()?.get(ip)?.country_code ?? null;
}
