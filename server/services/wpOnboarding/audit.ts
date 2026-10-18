import type { Request } from 'express';
import { securityLogger } from '../securityLogger';

export type WpAccountOutcome =
  | 'CREATED'
  | 'PROOF_FAILED'
  | 'ACCOUNT_EXISTS'
  | 'VERIFIED_ELSEWHERE'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

/**
 * One security log entry for each account request that passed the body
 * checks (spec 5.5): the outcome, the IP and the host. Never the email.
 */
export function logWpAccountOutcome(
  req: Request,
  host: string | null,
  outcome: WpAccountOutcome,
): void {
  void securityLogger.log({
    eventType: 'wp_account_request',
    severity: 'info',
    ipAddress: req.ip ?? 'unknown',
    requestMethod: req.method,
    requestPath: req.originalUrl.split('?')[0],
    metadata: { outcome, host },
  });
}
