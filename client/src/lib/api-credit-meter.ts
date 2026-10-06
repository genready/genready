export interface ApiCreditMeter {
  used: number;
  limit: number | null;
  isUnlimited: boolean;
  /** 0 to 100+, for the bar and the 80% / 100% warnings. 0 when unlimited. */
  percent: number;
}

interface UsageWithCredits {
  apiCredits?: { used: number; limit: number | null; isUnlimited: boolean };
}

/**
 * The API-credit numbers for the API keys page. The page used to read the
 * top-level used/limit fields of /api/usage, which are the daily web-scan
 * guardrail: Agency saw "5 / ∞" for 3,000 credits, and a Free user at the
 * daily scan cap was told their monthly API credits were used up.
 */
export function apiCreditMeter(usage: UsageWithCredits | undefined): ApiCreditMeter | null {
  const credits = usage?.apiCredits;
  if (!credits) return null;
  const percent =
    credits.isUnlimited || !credits.limit ? 0 : Math.round((credits.used / credits.limit) * 100);
  return { used: credits.used, limit: credits.limit, isUnlimited: credits.isUnlimited, percent };
}
