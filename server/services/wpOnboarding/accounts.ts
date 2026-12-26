import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import type { DbExecutor } from '../../dbExecutor';
import { passwordResetTokens, users } from '@shared/schemas/auth';
import { domains } from '@shared/schemas/domains';
import { generateApiKey } from '../apiKeyService';
import { generateVerificationToken } from '../domainService';
import { WORDPRESS_SCOPES } from '../oauth/wordpressClient';
import { isSelfHosted } from '../../selfHost/mode';
import { SignupClosedError } from '../../selfHost/signup';
import { adoptAnonymousScans } from './anonymousScanStore';

/** The set-password link lives 7 days, the account 30 (R11). */
export const SET_PASSWORD_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function accountNameFor(email: string): string {
  const local = email.split('@')[0];
  return (local || email).slice(0, 255);
}

export function keyNameFor(host: string): string {
  return `WordPress: ${host}`.slice(0, 100);
}

export function setPasswordLink(baseUrl: string, token: string): string {
  return `${baseUrl}/reset-password?token=${token}&set=1`;
}

export interface NewWordpressAccount {
  /** Trimmed and lower case. */
  email: string;
  /** normalizeHostname of the site host. */
  host: string;
  pluginVersion: string | null;
  tokenHashes: string[];
}

export type CreateAccountResult =
  | {
      ok: true;
      userId: string;
      apiKey: string;
      domainId: string;
      verificationToken: string;
      adoptedScanIds: string[];
      resetToken: string;
    }
  | { ok: false; reason: 'account_exists' | 'verified_elsewhere' };

type CreatedAccount = Extract<CreateAccountResult, { ok: true }>;

/**
 * getUserByEmail compares exactly, and Google sign-in stores the email as
 * Google sends it. Spec 14.1 wants another letter case to count as the same
 * email, so this compares in lower case.
 */
export function emailAccountQuery(executor: DbExecutor, email: string) {
  return executor
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
    .limit(1);
}

export async function emailHasAccount(email: string): Promise<boolean> {
  return (await emailAccountQuery(db, email)).length > 0;
}

/** The constraint of a Postgres unique violation, whether Drizzle wraps it or not. */
export function uniqueConstraintOf(error: unknown): string | null {
  const e = error as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  } | null;
  if (e?.code === '23505') return e.constraint ?? null;
  if (e?.cause?.code === '23505') return e.cause.constraint ?? null;
  return null;
}

/** A free user that the plugin made: no password, username or Google ID. */
async function insertWordpressUser(tx: DbExecutor, email: string): Promise<string> {
  const [user] = await tx
    .insert(users)
    .values({
      email,
      name: accountNameFor(email),
      role: 'user',
      plan: 'free',
      createdVia: 'wordpress',
    })
    .returning({ id: users.id });
  return user.id;
}

/** The site host as a verified wordpress domain of the new user. */
async function insertVerifiedDomain(
  tx: DbExecutor,
  userId: string,
  input: NewWordpressAccount,
  now: Date,
): Promise<{ domainId: string; verificationToken: string }> {
  const verificationToken = generateVerificationToken();
  const [domain] = await tx
    .insert(domains)
    .values({
      userId,
      hostname: input.host,
      displayName: input.host,
      verificationToken,
      verificationStatus: 'verified',
      verificationMethod: 'wordpress',
      verifiedAt: now,
      lastVerificationCheck: now,
      connectedVia: 'wordpress',
      pluginVersion: input.pluginVersion,
      lastSeenAt: now,
    })
    .returning({ id: domains.id });
  return { domainId: domain.id, verificationToken };
}

/** The one-site key for the plugin, made inside the transaction. */
async function makeSiteKey(
  tx: DbExecutor,
  userId: string,
  host: string,
  domainId: string,
): Promise<string> {
  const key = await generateApiKey(userId, keyNameFor(host), WORDPRESS_SCOPES, domainId, tx);
  return key.plaintextKey;
}

/** A set-password token that works for SET_PASSWORD_TTL_MS. */
async function insertSetPasswordToken(tx: DbExecutor, userId: string, now: Date): Promise<string> {
  const resetToken = randomBytes(32).toString('hex');
  await tx.insert(passwordResetTokens).values({
    userId,
    token: resetToken,
    expiresAt: new Date(now.getTime() + SET_PASSWORD_TTL_MS),
  });
  return resetToken;
}

/** Every step of spec 8.1, in order, on one transaction handle. */
async function createAccountSteps(
  tx: DbExecutor,
  input: NewWordpressAccount,
  now: Date,
): Promise<CreatedAccount> {
  const userId = await insertWordpressUser(tx, input.email);
  const { domainId, verificationToken } = await insertVerifiedDomain(tx, userId, input, now);
  const adoptedScanIds = await adoptAnonymousScans(tx, {
    userId,
    host: input.host,
    tokenHashes: input.tokenHashes,
    now,
  });
  const apiKey = await makeSiteKey(tx, userId, input.host, domainId);
  const resetToken = await insertSetPasswordToken(tx, userId, now);
  return {
    ok: true,
    userId,
    apiKey,
    domainId,
    verificationToken,
    adoptedScanIds,
    resetToken,
  };
}

/**
 * Spec 8.1 in one transaction: user, verified domain, adoption, one-site key,
 * set-password token. Any failure rolls back every step. A new user has no
 * domains, so the Free limit and findSameSite of ensureDomainForUser cannot
 * refuse; uq_domains_verified_hostname still guards the host.
 */
export async function createWordpressAccount(
  input: NewWordpressAccount,
  now: Date = new Date(),
): Promise<CreateAccountResult> {
  if (isSelfHosted()) throw new SignupClosedError();
  try {
    return await db.transaction((tx) => createAccountSteps(tx, input, now));
  } catch (error) {
    const constraint = uniqueConstraintOf(error);
    if (constraint === 'users_email_unique') return { ok: false, reason: 'account_exists' };
    if (constraint === 'uq_domains_verified_hostname')
      return { ok: false, reason: 'verified_elsewhere' };
    throw error;
  }
}
