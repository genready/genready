/** A live (not archived) site of one account. */
export interface SiteRow {
  id: string;
  createdAt: Date;
  pausedAt: Date | null;
}

const byCreatedAt = (a: SiteRow, b: SiteRow) => a.createdAt.getTime() - b.createdAt.getTime();
const byPausedAt = (a: SiteRow, b: SiteRow) =>
  (a.pausedAt?.getTime() ?? 0) - (b.pausedAt?.getTime() ?? 0);

/**
 * Picks the sites that stay active under the limit.
 * 1. No limit: all sites.
 * 2. The picked sites that are live, when they fit: those come first.
 *    Otherwise (no pick, or it does not fit) the list starts empty.
 * 3. Free places go to the other sites: unpaused first (oldest creation date
 *    first), then paused (oldest pause first). With no pause on any site this
 *    keeps the oldest sites by creation date.
 */
export function chooseKeptSites(
  sites: readonly SiteRow[],
  pick: readonly string[] | null,
  limit: number | null,
): Set<string> {
  if (limit === null) return new Set(sites.map((s) => s.id));

  const picked = new Set(pick ?? []);
  const pickMembers = sites.filter((s) => picked.has(s.id));
  const base = pickMembers.length <= limit ? pickMembers : [];
  const inBase = new Set(base.map((s) => s.id));
  const rest = sites.filter((s) => !inBase.has(s.id));
  const unpaused = rest.filter((s) => s.pausedAt === null).sort(byCreatedAt);
  const paused = rest.filter((s) => s.pausedAt !== null).sort(byPausedAt);
  const fill = [...unpaused, ...paused].slice(0, limit - base.length);
  return new Set([...base, ...fill].map((s) => s.id));
}
