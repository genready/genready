import { db } from '../db';
import { domains } from '@shared/schemas/domains';
import { and, eq, isNull, isNotNull, lt, or } from 'drizzle-orm';
import { runVerification, type VerificationMethod } from '../services/domainService';
import { storage } from '../storage';
import { sendVerificationLostEmail } from '../services/emailNotifications';
import { isUnclaimed } from '../services/wpOnboarding/unclaimed';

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
      if (result.status === 'failed' && result.transient) {
        console.warn(
          `[verification-recheck] ${d.hostname} could not be rechecked, keeping it verified: ${result.detail}`,
        );
      } else if (result.status === 'failed') {
        console.warn(`[verification-recheck] ${d.hostname} failed recheck: ${result.detail}`);
        // Tell the owner. The domain is now unverified, which they would
        // otherwise only discover by opening it.
        const owner = await storage.getUser(d.userId);
        // The WordPress plugin made this account and its owner has not
        // claimed it yet: the email would reach someone who never signed up.
        if (owner && isUnclaimed(owner)) {
          console.warn(
            `[verification-recheck] ${d.hostname} lost verification; owner account unclaimed, no email`,
          );
        } else if (owner?.email) {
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
