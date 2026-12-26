/** Environment settings of Listen. Pure: every function reads only the env it is given. */
import { aiTrackingState } from '../aiTracking/config';

type Env = Record<string, string | undefined>;

export type ListenState = 'enabled' | 'disabled' | 'not_configured';

/**
 * Listen runs only when its flag is 1 and AI visibility tracking is enabled too. It needs the key
 * and the SERP zone. Reddit posts are found with the Bright Data discover by keyword first; the
 * zone is for the Google search of the Reddit fallback and of X.
 *
 * A self-hosted copy also needs OPENROUTER_API_KEY. The model picks the posts: without it the owner
 * pays Bright Data and sees none.
 */
export function listenState(env: Env = process.env): ListenState {
  if (!env.BRIGHTDATA_API_KEY?.trim() || !env.BRIGHTDATA_SERP_ZONE?.trim()) {
    return 'not_configured';
  }
  if (env.SELF_HOSTED === '1' && !env.OPENROUTER_API_KEY?.trim()) return 'not_configured';
  if (env.LISTEN_ENABLED !== '1') return 'disabled';
  return aiTrackingState(env) === 'enabled' ? 'enabled' : 'disabled';
}

/** X posts need the flag and a Bright Data SERP zone. */
export function xEnabled(env: Env = process.env): boolean {
  return env.LISTEN_X_ENABLED === '1' && !!env.BRIGHTDATA_SERP_ZONE?.trim();
}

export interface ListenLimits {
  capUsd: number;
  usdPer1kRecords: number;
  usdPer1kSerp: number;
  billingDay: number;
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function listenLimits(env: Env = process.env): ListenLimits {
  const billingDay = Math.floor(positiveNumber(env.BRIGHTDATA_BILLING_DAY, 1));
  return {
    capUsd: positiveNumber(env.BRIGHTDATA_MONTHLY_CAP_USD, 50),
    usdPer1kRecords: positiveNumber(env.BRIGHTDATA_USD_PER_1K_RECORDS, 1.5),
    usdPer1kSerp: positiveNumber(env.BRIGHTDATA_USD_PER_1K_SERP, 1.5),
    billingDay: Math.min(28, Math.max(1, billingDay)),
  };
}
