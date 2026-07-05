import { ApiError } from '@/lib/queryClient';

/**
 * What the UI should do with a failed POST /api/analyze call.
 * Shared by the home page and the report page's re-scan input so the
 * guardrail handling can't drift between the two.
 */
export type ScanErrorAction =
  | { kind: 'signup' }
  | { kind: 'upgrade'; resetAt: string | null; plan?: string }
  | { kind: 'error'; message: string };

/**
 * Classify an /api/analyze failure. The server's 429 shape
 * (server/routes/reports.ts) is:
 * `{ code: 'SCAN_GUARDRAIL_REACHED', reason: 'anon_daily_cap' | 'user_daily_cap', resetAt, plan }`
 * - anon_daily_cap -> signup prompt (creating an account lifts the anon cap)
 * - anything else under that code -> upgrade prompt (future reasons degrade
 *   to the upgrade path rather than a raw error string)
 * A legacy message-substring fallback covers cached/older error text.
 */
export function classifyScanError(error: unknown): ScanErrorAction {
  const body = error instanceof ApiError ? error.body : {};
  const message = (error as Error | null)?.message || 'Failed to start analysis. Please try again.';

  if (body?.code === 'SCAN_GUARDRAIL_REACHED') {
    if (body.reason === 'anon_daily_cap') {
      return { kind: 'signup' };
    }
    return {
      kind: 'upgrade',
      resetAt: (body.resetAt as string | null | undefined) ?? null,
      plan: body.plan as string | undefined,
    };
  }

  // Fallback for older/legacy error messages without structured codes.
  if (message.includes('free scan') || message.includes('Sign up')) {
    return { kind: 'signup' };
  }

  return { kind: 'error', message };
}
