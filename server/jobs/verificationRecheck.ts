import { db } from '../db';
import { domains } from '@shared/schemas/domains';
import { and, eq, isNull, isNotNull, lt, or } from 'drizzle-orm';
import { runVerification, type VerificationMethod } from '../services/domainService';
import { storage } from '../storage';
import { sendVerificationLostEmail } from '../services/emailNotifications';

export async function recheckVerifications(): Promise<void> {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);

  const toCheck = await db
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.verificationStatus, 'verified'),
        isNull(domains.archivedAt),
        isNotNull(domains.verificationMethod),
        or(isNull(domains.lastVerificationCheck), lt(domains.lastVerificationCheck, sevenDaysAgo)),
      ),
    );

  console.log(`[verification-recheck] checking ${toCheck.length} domain(s)`);

  for (const d of toCheck) {
    if (!d.verificationMethod) continue;
    try {
      const result = await runVerification(d, d.verificationMethod as VerificationMethod);
      if (result.status === 'failed') {
        console.warn(`[verification-recheck] ${d.hostname} failed recheck: ${result.detail}`);
        // Tell the owner. The domain is now unverified, which they would
        // otherwise only discover by opening it.
        const owner = await storage.getUser(d.userId);
        if (owner?.email) {
          await sendVerificationLostEmail({
            to: owner.email,
            hostname: d.hostname,
            detail: result.detail,
            domainId: d.id,
          });
        }
      }
    } catch (err) {
      console.error(`[verification-recheck] error checking ${d.hostname}:`, err);
    }
  }
}

export function startVerificationRecheckSchedule(): NodeJS.Timeout {
  const ONE_HOUR = 60 * 60 * 1000;
  void recheckVerifications().catch((err) =>
    console.error('[verification-recheck] startup run failed:', err),
  );
  return setInterval(() => {
    void recheckVerifications().catch((err) =>
      console.error('[verification-recheck] scheduled run failed:', err),
    );
  }, ONE_HOUR);
}
