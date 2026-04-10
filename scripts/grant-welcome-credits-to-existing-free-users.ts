/**
 * One-shot migration: grant 5 welcome scan credits to every existing user
 * currently on the `free` plan who has not already received a welcome grant.
 *
 * Idempotent. Safe to run multiple times.
 *
 * Usage:
 *   npx tsx scripts/grant-welcome-credits-to-existing-free-users.ts
 */
import { db } from '../server/db';
import { users } from '@shared/schemas/auth';
import { storage } from '../server/storage';
import { eq } from 'drizzle-orm';

async function main() {
  console.log('Fetching all users on plan=free...');
  const freeUsers = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.plan, 'free'));

  console.log(`Found ${freeUsers.length} free users.`);

  let granted = 0;
  let skipped = 0;
  let failed = 0;

  for (const user of freeUsers) {
    try {
      const result = await storage.grantWelcomeCredits(user.id, 5);
      if (result.granted) {
        granted += 1;
      } else {
        skipped += 1;
      }
    } catch (err) {
      failed += 1;
      console.error(`Failed for user ${user.id} (${user.email}):`, err);
    }
  }

  console.log('');
  console.log('─── Summary ───');
  console.log(`Total free users: ${freeUsers.length}`);
  console.log(`Granted:          ${granted}`);
  console.log(`Skipped (had):    ${skipped}`);
  console.log(`Failed:           ${failed}`);

  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Migration script crashed:', err);
  process.exit(1);
});
