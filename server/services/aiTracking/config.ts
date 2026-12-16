/** Environment settings of AI visibility tracking. Pure: every function reads only the env it is given. */

type Env = Record<string, string | undefined>;

export type AiTrackingState = 'enabled' | 'disabled' | 'not_configured';

export function aiTrackingState(env: Env = process.env): AiTrackingState {
  if (!env.CLORO_API_KEY?.trim()) return 'not_configured';
  return env.AI_TRACKING_ENABLED === '1' ? 'enabled' : 'disabled';
}

/** Unset means inline. Any other value than "inline" turns the job off in this process. */
export function workerMode(env: Env = process.env): 'inline' | 'off' {
  const value = env.AI_TRACKING_WORKER;
  return value === undefined || value === 'inline' ? 'inline' : 'off';
}

export interface SpendLimits {
  capUsd: number;
  usdPer1k: number;
  billingDay: number;
  snapshotDailyCap: number;
  snapshotMonthlyCapUsd: number;
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function spendLimits(env: Env = process.env): SpendLimits {
  const billingDay = Math.floor(positiveNumber(env.CLORO_BILLING_DAY, 1));
  return {
    capUsd: positiveNumber(env.CLORO_MONTHLY_CAP_USD, 100),
    usdPer1k: positiveNumber(env.CLORO_USD_PER_1K_CREDITS, 0.4),
    billingDay: Math.min(28, Math.max(1, billingDay)),
    snapshotDailyCap: positiveNumber(env.AI_SNAPSHOT_DAILY_CAP, 25),
    snapshotMonthlyCapUsd: positiveNumber(env.AI_SNAPSHOT_MONTHLY_CAP_USD, 10),
  };
}

export function dbSizeAlertGb(env: Env = process.env): number {
  return positiveNumber(env.DB_SIZE_ALERT_GB, 10);
}

export interface LlmSettings {
  apiKey: string;
  model: string;
}

const DEFAULT_LLM_MODEL = 'deepseek/deepseek-v4.1-flash-1017';

/** OpenRouter only. Never log the returned object: it holds the API key. */
export function llmSettings(env: Env = process.env): LlmSettings | null {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  return { apiKey, model: env.AI_TRACKING_LLM_MODEL?.trim() || DEFAULT_LLM_MODEL };
}
