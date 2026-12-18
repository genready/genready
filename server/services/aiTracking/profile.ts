/**
 * The tracking profile of a domain: the Search Console consent, the save of the
 * reviewed prompts, and the start of the tracking. Every function is safe with
 * 2 callers at the same time: the profile row is the lock.
 *
 * A profile that is draft without reviewed_at is not set up yet. A profile that
 * is draft with reviewed_at waits: activateWaitingProfiles starts it when the
 * spend allows a new site.
 */
import type { PoolClient } from '@neondatabase/serverless';
import {
  MAX_BRANDED_PROMPTS,
  type ProfileStatus,
  type PromptGroup,
  type PromptSource,
  type Schedule,
} from '../../../shared/aiTracking';
import type { ProfileSaveBody } from '../../../shared/aiVisibilityTypes';
import { pool } from '../../db';
import { checkStart } from './activations';
import { isBrandedPrompt } from './analysis';
import { createRunsForDay, errorLabel, hasTracking } from './queue';
import { addDays, nextScheduledDay, schedulePatternFor, todayUtc } from './schedule';
import { getSpendStatus } from './spend';
import { inTransaction } from './transaction';

export type ProfileSaveErrorCode = 'NOT_FOUND' | 'TOO_MANY_BRANDED';

/** The save was refused and nothing was stored. */
export class ProfileSaveError extends Error {
  readonly code: ProfileSaveErrorCode;
  constructor(code: ProfileSaveErrorCode) {
    super(code);
    this.name = 'ProfileSaveError';
    this.code = code;
  }
}

/** Stores when the user allowed the use of the Search Console queries. Makes a missing profile as draft. */
export async function recordSearchConsoleConsent(
  domainId: string,
  now: Date = new Date(),
): Promise<void> {
  const { schedule, slotMinute } = schedulePatternFor(domainId);
  await pool.query(
    `INSERT INTO ai_tracking_profiles (domain_id, schedule, slot_minute, search_console_consent_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (domain_id) DO UPDATE
     SET search_console_consent_at = EXCLUDED.search_console_consent_at, updated_at = $4`,
    [domainId, schedule, slotMinute, now],
  );
}

// --- Start of the tracking ------------------------------------------------------

interface Owner {
  userId: string;
  plan: string | null;
  role: string;
}

/**
 * Starts the tracking of a locked draft profile when the start limit of the
 * owner allows it: the runs of today and the next run day. Both are in the
 * transaction of the caller, so a profile is never active without its first
 * runs. The same site again in 30 days gets no runs today. False: the profile
 * stays draft and activateWaitingProfiles starts it later.
 */
async function activateProfile(
  client: PoolClient,
  domainId: string,
  schedule: Schedule,
  owner: Owner,
  now: Date,
): Promise<boolean> {
  const decision = await checkStart(client, owner, domainId, now);
  if (!decision.allowed) return false;
  const today = todayUtc(now);
  await client.query(
    `UPDATE ai_tracking_profiles
     SET status = 'active', next_run_date = $2, last_error = NULL, updated_at = $3
     WHERE domain_id = $1`,
    [domainId, nextScheduledDay(schedule, addDays(today, 1)), now],
  );
  if (decision.firstDay) await createRunsForDay(domainId, today, 'track', client);
  return true;
}

/** False: the profile no longer waits, a save or another worker holds it now, or the start limit is reached. */
function activateIfWaiting(domainId: string, now: Date): Promise<boolean> {
  return inTransaction(async (client) => {
    const { rows } = await client.query<{
      schedule: Schedule;
      user_id: string;
      plan: string | null;
      role: string;
    }>(
      `SELECT p.schedule, d.user_id, u.plan, u.role
       FROM ai_tracking_profiles p JOIN domains d ON d.id = p.domain_id
       JOIN users u ON u.id = d.user_id
       WHERE p.domain_id = $1 AND p.status = 'draft' AND p.reviewed_at IS NOT NULL
         AND d.verification_status = 'verified' AND d.archived_at IS NULL
       FOR UPDATE OF p SKIP LOCKED`,
      [domainId],
    );
    const row = rows[0];
    if (!row) return false;
    const owner = { userId: row.user_id, plan: row.plan, role: row.role };
    return activateProfile(client, domainId, row.schedule, owner, now);
  });
}

/**
 * Starts the reviewed profiles that waited for capacity, for the verification of
 * the domain or for a paid plan. Only while the spend level is ok. Returns how many.
 */
export async function activateWaitingProfiles(now: Date): Promise<number> {
  const { rows } = await pool.query<{ domain_id: string; plan: string | null; role: string }>(
    `SELECT p.domain_id, u.plan, u.role
     FROM ai_tracking_profiles p
     JOIN domains d ON d.id = p.domain_id
     JOIN users u ON u.id = d.user_id
     WHERE p.status = 'draft' AND p.reviewed_at IS NOT NULL
       AND d.verification_status = 'verified' AND d.archived_at IS NULL
     ORDER BY p.reviewed_at, p.domain_id`,
  );
  const waiting = rows.filter(hasTracking);
  if (waiting.length === 0 || (await getSpendStatus(now)).level !== 'ok') return 0;
  let activated = 0;
  for (const { domain_id: domainId } of waiting) {
    try {
      if (await activateIfWaiting(domainId, now)) activated += 1;
    } catch (err) {
      console.error(`[ai-tracking] the start of domain ${domainId} failed: ${errorLabel(err)}`);
    }
  }
  return activated;
}

// --- Save -----------------------------------------------------------------------

interface StoredPrompt {
  id: string;
  text: string;
  search_query: string;
  group: PromptGroup;
  branded: boolean;
  source: PromptSource;
}

interface NewPrompt {
  text: string;
  searchQuery: string;
  group: PromptGroup;
  branded: boolean;
  source: PromptSource;
}

const contentKey = (text: string, searchQuery: string) => JSON.stringify([text, searchQuery]);

/**
 * Compares the body with the active rows by content. The ids in the body are not
 * used: an id of another domain or of a snapshot has no effect, and a body that
 * is sent twice before the client knows the ids keeps its rows.
 */
function planPrompts(
  body: ProfileSaveBody,
  active: readonly StoredPrompt[],
): {
  keepIds: string[];
  regroup: { id: string; group: PromptGroup }[];
  insert: NewPrompt[];
} {
  const storedByContent = new Map(
    active.map((row) => [contentKey(row.text, row.search_query), row]),
  );
  const storedFor = (p: ProfileSaveBody['prompts'][number]) =>
    storedByContent.get(contentKey(p.text, p.searchQuery));
  const wanted = new Map<string, ProfileSaveBody['prompts'][number]>();
  for (const prompt of body.prompts) {
    const key = prompt.text.toLowerCase();
    const first = wanted.get(key);
    // Of 2 prompts that differ only in case, the one that is stored already wins.
    if (!first || (!storedFor(first) && storedFor(prompt))) wanted.set(key, prompt);
  }
  const planned = [...wanted.values()].map((prompt) => {
    const stored = storedFor(prompt);
    const branded = isBrandedPrompt(prompt.text, body.brandNames);
    const unbranded = prompt.group === 'branded' ? 'topic' : prompt.group;
    const group: PromptGroup = branded ? 'branded' : unbranded;
    const kept = stored?.branded === branded ? stored : null;
    return { prompt, stored, kept, branded, group };
  });
  if (planned.filter((p) => p.branded).length > MAX_BRANDED_PROMPTS) {
    throw new ProfileSaveError('TOO_MANY_BRANDED');
  }
  return {
    keepIds: planned.flatMap(({ kept }) => (kept ? [kept.id] : [])),
    regroup: planned.flatMap(({ kept, group }) =>
      kept && kept.group !== group ? [{ id: kept.id, group }] : [],
    ),
    insert: planned
      .filter((p) => !p.kept)
      .map(({ prompt, stored, branded, group }) => ({
        text: prompt.text,
        searchQuery: prompt.searchQuery,
        group,
        branded,
        source: stored?.source ?? prompt.source,
      })),
  };
}

async function replacePrompts(
  client: PoolClient,
  domainId: string,
  body: ProfileSaveBody,
  now: Date,
): Promise<void> {
  const { rows: active } = await client.query<StoredPrompt>(
    `SELECT id, text, search_query, "group", branded, source FROM ai_tracking_prompts
     WHERE domain_id = $1 AND kind = 'track' AND retired_at IS NULL`,
    [domainId],
  );
  const { keepIds, regroup, insert } = planPrompts(body, active);
  await client.query(
    `UPDATE ai_tracking_prompts SET retired_at = $3
     WHERE domain_id = $1 AND kind = 'track' AND retired_at IS NULL AND id <> ALL($2::uuid[])`,
    [domainId, keepIds, now],
  );
  if (regroup.length > 0) {
    // The group is only a label of the dialog, so the row and its history stay.
    await client.query(
      `UPDATE ai_tracking_prompts q SET "group" = t.grp
       FROM unnest($1::uuid[], $2::text[]) AS t(id, grp) WHERE q.id = t.id`,
      [regroup.map((p) => p.id), regroup.map((p) => p.group)],
    );
  }
  if (insert.length === 0) return;
  await client.query(
    `INSERT INTO ai_tracking_prompts
       (domain_id, text, search_query, "group", branded, source, kind, created_at)
     SELECT $1, t.text, t.search_query, t.grp, t.branded, t.source, 'track', $7
     FROM unnest($2::text[], $3::text[], $4::text[], $5::boolean[], $6::text[])
       AS t(text, search_query, grp, branded, source)`,
    [
      domainId,
      insert.map((p) => p.text),
      insert.map((p) => p.searchQuery),
      insert.map((p) => p.group),
      insert.map((p) => p.branded),
      insert.map((p) => p.source),
      now,
    ],
  );
}

/** Makes a missing profile, then locks it: a second save of the domain waits here. */
async function lockProfile(
  client: PoolClient,
  domainId: string,
): Promise<{ status: ProfileStatus; schedule: Schedule }> {
  const { schedule, slotMinute } = schedulePatternFor(domainId);
  await client.query(
    `INSERT INTO ai_tracking_profiles (domain_id, schedule, slot_minute) VALUES ($1, $2, $3)
     ON CONFLICT (domain_id) DO NOTHING`,
    [domainId, schedule, slotMinute],
  );
  const { rows } = await client.query<{ status: ProfileStatus; schedule: Schedule }>(
    'SELECT status, schedule FROM ai_tracking_profiles WHERE domain_id = $1 FOR UPDATE',
    [domainId],
  );
  return rows[0];
}

/** A spend that cannot be read does not stop the save: the profile waits as draft. */
async function hasCapacity(now: Date): Promise<boolean> {
  try {
    return (await getSpendStatus(now)).level === 'ok';
  } catch (err) {
    console.error(`[ai-tracking] the spend was not read for a save: ${errorLabel(err)}`);
    return false;
  }
}

/**
 * Saves the reviewed settings and starts the tracking of a draft profile when the
 * spend is ok, the domain is verified, the owner has the feature and the start
 * limit of the owner allows it (activations.ts). Otherwise the
 * profile stays draft and activateWaitingProfiles starts it later. Throws
 * ProfileSaveError.
 */
export async function saveProfile(
  userId: string,
  domainId: string,
  body: ProfileSaveBody,
  now: Date = new Date(),
): Promise<{ status: ProfileStatus; activated: boolean }> {
  // Before the transaction: no second connection while the profile is locked.
  const capacity = await hasCapacity(now);
  return inTransaction(async (client) => {
    const { rows } = await client.query<{
      verification_status: string;
      plan: string | null;
      role: string;
    }>(
      `SELECT d.verification_status, u.plan, u.role
       FROM domains d JOIN users u ON u.id = d.user_id
       WHERE d.id = $1 AND d.user_id = $2 AND d.archived_at IS NULL`,
      [domainId, userId],
    );
    const domain = rows[0];
    if (!domain) throw new ProfileSaveError('NOT_FOUND');
    const { status, schedule } = await lockProfile(client, domainId);
    await replacePrompts(client, domainId, body, now);
    await client.query(
      `UPDATE ai_tracking_profiles
       SET brand_names = $2, country = $3, language = $4, reviewed_at = $5, updated_at = $5
       WHERE domain_id = $1`,
      [domainId, body.brandNames, body.country, body.language, now],
    );
    const start =
      status === 'draft' &&
      capacity &&
      domain.verification_status === 'verified' &&
      hasTracking(domain);
    if (!start) return { status, activated: false };
    const owner = { userId, plan: domain.plan, role: domain.role };
    const activated = await activateProfile(client, domainId, schedule, owner, now);
    return activated ? { status: 'active', activated } : { status, activated };
  });
}
