/**
 * One-time clean-up: delete the false "AI crawlers blocked in robots.txt"
 * findings of sites where only a firewall blocks AI crawlers.
 *
 * Until December 2026 the fix plan of such a site said "Unblock AI crawlers in
 * robots.txt (0 pages)", and the finding was stored. It was never true, so it
 * must not stay open, and it must not become "verified": the client report then
 * lists a fix that nobody made.
 *
 * A row is deleted when it came from the site check, its owner did not ignore
 * it, and the last run of the site with an AI access answer has 0 pages blocked
 * by robots.txt and at least 1 page blocked by a firewall.
 *
 * Prints counts and finding ids only. Safe to run again.
 *
 *   npx tsx --env-file=.env scripts/delete-false-robots-findings.ts          (dry run)
 *   npx tsx --env-file=.env scripts/delete-false-robots-findings.ts --apply  (writes)
 */
import { pathToFileURL } from 'node:url';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { findings } from '@shared/schemas/findings';
import { siteAnalyses } from '@shared/schemas/domains';
import { isCheckError, type AiAccessMapResult, type SiteChecks } from '@shared/siteChecks';

const RULE = 'crawl.robots.ai_blocked';
const DOMAIN_OWNER = 'domain:';
const BATCH = 500;

interface FindingRow {
  id: string;
  ownerKey: string;
}
export interface RunRow {
  completedAt: Date | null;
  siteChecks: unknown;
}

/** The AI access answers of the runs of one site, the newest first. */
function answersOf(runs: readonly RunRow[]): AiAccessMapResult[] {
  return [...runs]
    .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
    .flatMap(({ siteChecks }) => {
      const access = (siteChecks as SiteChecks | null)?.aiAccess;
      return access && !isCheckError(access) ? [access] : [];
    });
}

/** Do the runs of a site say that its robots.txt finding is about a firewall only? */
export function isFirewallOnly(runs: readonly RunRow[]): boolean {
  const [last] = answersOf(runs);
  return last?.totalBlockedPages === 0 && (last.firewallBlockedPages ?? 0) > 0;
}

export async function deleteFalseRobotsFindings({
  apply,
  print = console.log,
}: {
  apply: boolean;
  print?: (line: string) => void;
}): Promise<void> {
  // Loaded here, so that an import of this file does not open a database.
  const { db } = await import('../server/db');
  const candidate = and(
    eq(findings.ruleId, RULE),
    eq(findings.scopeLevel, 'site'),
    ne(findings.status, 'ignored'),
  );
  const rows: FindingRow[] = await db
    .select({ id: findings.id, ownerKey: findings.ownerKey })
    .from(findings)
    .where(candidate);

  const ids: string[] = [];
  let blockedBefore = 0;
  for (const { id, ownerKey } of rows) {
    if (!ownerKey.startsWith(DOMAIN_OWNER)) continue;
    const runs = await db
      .select({ completedAt: siteAnalyses.completedAt, siteChecks: siteAnalyses.siteChecks })
      .from(siteAnalyses)
      .where(
        and(
          eq(siteAnalyses.domainId, ownerKey.slice(DOMAIN_OWNER.length)),
          eq(siteAnalyses.status, 'complete'),
        ),
      );
    if (!isFirewallOnly(runs)) continue;
    ids.push(id);
    if (answersOf(runs).some((access) => access.totalBlockedPages > 0)) blockedBefore++;
  }

  print(`Site findings of the robots.txt rule, not ignored: ${rows.length}`);
  print(`About a firewall only: ${ids.length}`);
  print(`Of these, robots.txt did block pages in an earlier run: ${blockedBefore}`);
  for (const id of ids) print(id);
  if (!apply) {
    print('Dry run: nothing was deleted. Add --apply to delete these findings.');
    return;
  }

  let deleted = 0;
  for (let i = 0; i < ids.length; i += BATCH) {
    const gone = await db
      .delete(findings)
      // The same conditions again: an owner can ignore a finding in the meantime.
      .where(and(candidate, inArray(findings.id, ids.slice(i, i + BATCH))))
      .returning({ id: findings.id });
    deleted += gone.length;
  }
  print(`Deleted: ${deleted}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  deleteFalseRobotsFindings({ apply: process.argv.includes('--apply') }).then(
    () => process.exit(0),
    (error: unknown) => {
      console.error('The clean-up failed:', error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
