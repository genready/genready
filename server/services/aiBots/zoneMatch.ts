import { domainToASCII } from 'node:url';

export interface MatchZone {
  rowId: string;
  name: string;
  connectionCreatedAt: Date;
}

/** Lowercase ASCII (punycode), without a final dot. '' for an invalid name. */
function cleanName(raw: string): string {
  return domainToASCII(raw.trim().toLowerCase().replace(/\.$/, ''));
}

/**
 * The row id of the zone a host belongs to: the zone with the name of the host or of a parent
 * of it. The longest name wins, then the oldest connection, then the lower row id, so the
 * order of the zones never changes the answer.
 */
export function zoneForHost(hostname: string, zones: MatchZone[]): string | null {
  const host = cleanName(hostname);
  const [best] = zones
    .map((zone) => ({ ...zone, name: cleanName(zone.name) }))
    .filter(({ name }) => name !== '' && (host === name || host.endsWith(`.${name}`)))
    .sort(
      (a, b) =>
        b.name.length - a.name.length ||
        a.connectionCreatedAt.getTime() - b.connectionCreatedAt.getTime() ||
        (a.rowId < b.rowId ? -1 : 1),
    );
  return best?.rowId ?? null;
}
