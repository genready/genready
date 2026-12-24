/**
 * Which Postgres driver fits an address. No imports: drizzle.config.ts loads
 * this file too, and drizzle-kit loads it as CommonJS.
 */
export type DatabaseDriver = 'neon' | 'pg';

function isNeonHost(url: string): boolean {
  let host: string;
  try {
    // Both drivers parse the address with the same base.
    host = new URL(url, 'postgres://base').hostname;
  } catch {
    // Not a URL. `pg` gives the error, and hides the address in it.
    return false;
  }
  return host.toLowerCase().replace(/\.$/, '').endsWith('.neon.tech');
}

/**
 * `neon` for a host that ends with .neon.tech, `pg` for every other host.
 * `override` is DATABASE_DRIVER. The error never repeats a value: a person can
 * paste the address with its password into the wrong variable.
 */
export function pickDriver(url: string, override?: string): DatabaseDriver {
  const wanted = override?.trim();
  if (!wanted) return isNeonHost(url) ? 'neon' : 'pg';
  if (wanted === 'neon' || wanted === 'pg') return wanted;
  throw new Error(
    'DATABASE_DRIVER has a value that is not allowed. Use "neon" or "pg", or leave it empty.',
  );
}
