import { and, eq, isNull, ne } from 'drizzle-orm';
import { db } from '../../db';
import { domains, type Domain } from '@shared/schemas/domains';
import { searchConsoleConnections, searchConsoleProperties } from '@shared/schemas/searchConsole';
import { linkCloudflareSoon } from '../aiBots/linkSoon';
import { withAccessToken } from './connections';
import { GoogleApiError, GrantRevokedError, listSites } from './googleClient';
import { provesOwnership } from './matching';

interface Check {
  ok: boolean;
  detail: string;
  /** Google failed, so a proof may exist that we could not see. Not a lost proof. */
  transient?: boolean;
}

/** Postgres unique_violation, whether Drizzle wraps it or not. */
function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/**
 * Does one of the domain owner's active Google connections hold siteOwner
 * on a property that covers this hostname? Asks Google live. Never throws:
 * a failing connections query is a GenReady-side fault and comes back transient.
 * The detail is shown to the user, so it holds no token and no raw error text.
 */
export async function checkSearchConsoleOwnership(domain: Domain): Promise<Check> {
  let connections: { id: string }[];
  try {
    connections = await db
      .select({ id: searchConsoleConnections.id })
      .from(searchConsoleConnections)
      .where(
        and(
          eq(searchConsoleConnections.userId, domain.userId),
          eq(searchConsoleConnections.status, 'active'),
        ),
      );
  } catch (err) {
    console.warn(`[search-console] connections query failed: ${(err as Error)?.name}`);
    return {
      ok: false,
      transient: true,
      detail: 'Ownership could not be checked right now. Try again later.',
    };
  }
  if (connections.length === 0) {
    return {
      ok: false,
      detail:
        'No Google account with Search Console access is connected. Connect one, then verify again.',
    };
  }

  let revoked = 0;
  let unreachable = 0;
  let otherErrors = 0;
  for (const { id } of connections) {
    try {
      const sites = await withAccessToken(id, (token) => listSites(token));
      if (sites.some((site) => provesOwnership(domain.hostname, site))) {
        return { ok: true, detail: 'Google Search Console lists you as an owner of this site.' };
      }
    } catch (err) {
      if (err instanceof GrantRevokedError) revoked++;
      else if (err instanceof GoogleApiError) unreachable++;
      else otherErrors++;
      // Log the error class and status only. The message could echo request data.
      console.warn(
        `[search-console] ownership check failed for connection ${id}: ${
          err instanceof GoogleApiError ? `GoogleApiError ${err.status}` : (err as Error)?.name
        }`,
      );
    }
  }

  // A Google error means a proof may exist that we could not see. Say so,
  // and flag it, so the recheck does not read it as "you are not the owner".
  if (unreachable > 0) {
    return {
      ok: false,
      transient: true,
      detail: 'Google could not be reached, so ownership is not confirmed. Try again later.',
    };
  }
  // A GenReady-side fault (wrong or missing token key, Search Console not
  // configured, decrypt failure) is not a lost proof either. Without this, a
  // bad key would unverify every Search Console domain at the next recheck.
  if (otherErrors > 0) {
    return {
      ok: false,
      transient: true,
      detail: 'Ownership could not be checked right now. Try again later.',
    };
  }
  if (revoked === connections.length) {
    return {
      ok: false,
      detail: 'Google access was revoked. Connect your Google account again, then verify.',
    };
  }
  return {
    ok: false,
    detail: `None of your connected Google accounts is an Owner of ${domain.hostname} in Search Console. The Owner permission level is required.`,
  };
}

/**
 * Verify every unverified, non-archived domain of the user that a stored
 * Search Console property proves. Uses stored properties only, no Google
 * call. A domain verified by another method keeps its method. A hostname
 * that another account holds as verified is skipped. Returns the count.
 */
export async function autoVerify(userId: string): Promise<number> {
  const properties = await db
    .select({
      siteUrl: searchConsoleProperties.siteUrl,
      permissionLevel: searchConsoleProperties.permissionLevel,
    })
    .from(searchConsoleProperties)
    .innerJoin(
      searchConsoleConnections,
      eq(searchConsoleProperties.connectionId, searchConsoleConnections.id),
    )
    .where(
      and(
        eq(searchConsoleProperties.userId, userId),
        eq(searchConsoleConnections.status, 'active'),
      ),
    );
  if (properties.length === 0) return 0;

  const owned = await db
    .select()
    .from(domains)
    .where(and(eq(domains.userId, userId), isNull(domains.archivedAt)));

  let verified = 0;
  for (const domain of owned) {
    if (domain.verificationStatus === 'verified') continue;
    if (!properties.some((p) => provesOwnership(domain.hostname, p))) continue;
    const now = new Date();
    try {
      const updated = await db
        .update(domains)
        .set({
          verificationStatus: 'verified',
          verificationMethod: 'search_console',
          verifiedAt: now,
          lastVerificationCheck: now,
        })
        .where(and(eq(domains.id, domain.id), ne(domains.verificationStatus, 'verified')))
        .returning({ id: domains.id });
      verified += updated.length;
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Another account already holds this hostname as verified (uq_domains_verified_hostname).
      console.warn(`[search-console] ${domain.hostname} is verified by another account, skipped`);
    }
  }
  if (verified > 0) linkCloudflareSoon(userId);
  return verified;
}
