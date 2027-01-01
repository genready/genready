import { eq, inArray, or, sql } from 'drizzle-orm';
import { users } from '@shared/schemas/auth';
import { db } from '../db';
import { isSelfHosted } from '../selfHost/mode';
import { errorKind } from '../utils/logSafeError';
import { ownAddress } from '../utils/ownAddress';

const KEEP_MS = 5 * 60_000;

let cached: { ids: Promise<string[]>; until: number } | null = null;

/** Tests only. */
export function resetInternalAccounts(): void {
  cached = null;
}

/** INTERNAL_ACCOUNTS: addresses and `@domain` entries, separated by commas. */
function readSetting(): { emails: string[]; domains: string[] } {
  const entries = (process.env.INTERNAL_ACCOUNTS ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return {
    emails: entries.filter((entry) => !entry.startsWith('@')),
    domains: entries.filter((entry) => entry.startsWith('@')).map((entry) => entry.slice(1)),
  };
}

/**
 * The sites of the team: the `@domain` entries of INTERNAL_ACCOUNTS. The site
 * of GenReady itself is none: a visitor tries the scan with it.
 */
export function internalSites(): string[] {
  const product = new URL(ownAddress()).hostname.replace(/^www\./, '');
  return readSetting().domains.filter((domain) => domain !== product);
}

async function load(): Promise<string[]> {
  const { emails, domains } = readSetting();
  const email = sql`lower(${users.email})`;
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      or(
        // The admin of a self-hosted copy is the person who uses it.
        isSelfHosted() ? undefined : eq(users.role, 'admin'),
        eq(users.plan, 'internal'),
        emails.length ? inArray(email, emails) : undefined,
        // `name+test@` is the mailbox of `name@`.
        emails.length
          ? inArray(sql`regexp_replace(${email}, '[+][^@]*@', '@')`, emails)
          : undefined,
        domains.length ? inArray(sql`split_part(${email}, '@', 2)`, domains) : undefined,
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * The accounts of the team: admins of the cloud, the plan "internal" and
 * INTERNAL_ACCOUNTS.
 * Their use of GenReady is not counted as use by customers. Never rejects.
 */
export async function internalUserIds(): Promise<string[]> {
  if (!cached || cached.until <= Date.now()) {
    cached = { ids: load(), until: Date.now() + KEEP_MS };
  }
  const current = cached;
  try {
    return await current.ids;
  } catch (err) {
    if (cached === current) cached = null;
    // The message of a database error has the addresses of the setting.
    console.error(`[analytics] Could not read the internal accounts: ${errorKind(err)}`);
    return [];
  }
}
