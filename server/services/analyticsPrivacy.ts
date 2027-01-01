import { createHash, randomBytes } from 'crypto';
import { isIP } from 'net';

/**
 * Privacy rules for first-party analytics (app_events).
 *
 * GenReady runs without a cookie banner. That holds only while analytics never
 * store or read anything on the visitor's device (ePrivacy Art. 5(3) covers
 * localStorage as much as cookies), so:
 *
 *   - no browser identifier is stored with an event;
 *   - unique visitors are counted with a hash of IP and user agent under a salt
 *     that rotates every UTC day and lives only in this process's memory, so
 *     the same visitor cannot be linked across days (the Plausible/Umami
 *     approach);
 *   - IP addresses are stored truncated (IPv4 /24, IPv6 /48). The admin page
 *     reads the country from that with a local list (server/utils/ipCountry.ts).
 *
 * Security logging keeps full IPs in its own table under its own 90-day
 * retention; none of this applies there. The privacy policy (section 2.5)
 * describes these rules, so change both together.
 */

/** Zero the host part of an IP: IPv4 to /24, IPv6 to /48. Invalid input returns null. */
export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const candidate = mapped ? mapped[1] : ip;

  if (isIP(candidate) === 4) {
    return candidate.split('.').slice(0, 3).concat('0').join('.');
  }
  if (isIP(candidate) === 6) {
    const [head] = candidate.toLowerCase().split('::');
    const groups = head ? head.split(':') : [];
    const kept = [...groups, '0', '0', '0'].slice(0, 3);
    return `${kept.join(':')}::`;
  }
  return null;
}

export type VisitorHasher = (
  ip: string | null | undefined,
  userAgent?: string | null,
) => string | null;

/**
 * Build a daily-rotating visitor hasher. The salt for a UTC day is generated
 * on first use and replaced when the day changes; old salts are dropped, so a
 * past day's hashes can never be recomputed. A process restart also discards
 * the salt, which at worst counts one visitor twice on that day.
 */
export function createVisitorHasher(
  now: () => Date = () => new Date(),
  makeSalt: () => string = () => randomBytes(32).toString('hex'),
): VisitorHasher {
  let saltDay = '';
  let salt = '';

  return (ip, userAgent) => {
    if (!ip) return null;
    const day = now().toISOString().slice(0, 10);
    if (day !== saltDay) {
      saltDay = day;
      salt = makeSalt();
    }
    return createHash('sha256')
      .update(`${salt}|${ip}|${userAgent ?? ''}`)
      .digest('hex')
      .slice(0, 32);
  };
}

export const dailyVisitorId = createVisitorHasher();

/** How long app_events rows are kept. The privacy policy states 12 months. */
export const ANALYTICS_RETENTION_DAYS = 365;
