/**
 * Which Postgres driver fits an address. No imports: drizzle.config.ts loads
 * this file too, and drizzle-kit loads it as CommonJS.
 */
export type DatabaseDriver = 'neon' | 'pg';

const ADDRESS_ERROR =
  'DATABASE_URL must look like postgresql://user:password@host:5432/database, without quotes around it and with special characters in the password URL-encoded.';

/** The host that the driver connects to. Throws when the address is not usable. */
function hostOf(url: string): string {
  if (!/^postgres(ql)?:\/\//i.test(url)) throw new Error(ADDRESS_ERROR);
  // A name with a password but no host (`user:password@/database?host=...`) is
  // no URL. `pg` reads it with a placeholder host too.
  const parsed = [url, url.replace('@/', '@empty-host/')].map(parseUrl).find(Boolean);
  if (!parsed) throw new Error(ADDRESS_ERROR);
  const { hostname, searchParams } = parsed;
  const host = hostname === 'empty-host' ? '' : hostname;
  return host || (searchParams.get('host') ?? '');
}

function parseUrl(url: string): URL | null {
  return URL.canParse(url) ? new URL(url) : null;
}

const isNeonHost = (host: string) => host.toLowerCase().replace(/\.$/, '').endsWith('.neon.tech');

/**
 * `neon` for a host that ends with .neon.tech, `pg` for every other host.
 * `override` is DATABASE_DRIVER. No error repeats a value: the address holds
 * the password, and a person can paste it into the wrong variable.
 */
export function pickDriver(url: string, override?: string): DatabaseDriver {
  const host = hostOf(url);
  const wanted = override?.trim() || (isNeonHost(host) ? 'neon' : 'pg');
  if (wanted !== 'neon' && wanted !== 'pg') {
    throw new Error(
      'DATABASE_DRIVER has a value that is not allowed. Use "neon" or "pg", or leave it empty.',
    );
  }
  // The Neon driver reads the address as an http one. When it cannot, its
  // error carries the whole address, and the start jobs would log it.
  if (wanted === 'neon' && !URL.canParse(url.replace(/^postgres(ql)?:/i, 'http:'))) {
    throw new Error(ADDRESS_ERROR);
  }
  return wanted;
}
