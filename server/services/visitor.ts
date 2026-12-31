import type { Request } from 'express';
import { getClientIp } from '../middleware/securityMiddleware';
import { requestSignals, type TrafficSignals } from './traffic';

export interface Visitor {
  /** The full address. trackEvent stores it truncated. */
  ipAddress: string;
  userAgent: string | undefined;
  signals: TrafficSignals;
}

/**
 * Who sends a request, for an event that the server records. It is read
 * exactly as POST /api/events reads it. A different reading would give a
 * different visitor hash, and the event would never match the visit.
 */
export function visitorOf(req: Request): Visitor {
  return {
    ipAddress: getClientIp(req),
    userAgent: req.headers['user-agent'],
    signals: requestSignals(req),
  };
}
