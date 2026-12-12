/**
 * Who gets a regression email. Paid plans only, and only while the owner
 * keeps regression alerts on.
 */
import { storage } from '../storage';
import { hasFeature } from '@shared/plans';
import { resolveEffectivePlan } from './usageService';

export async function regressionEmailRecipient(userId: string): Promise<{ to: string } | null> {
  const user = await storage.getUser(userId);
  if (!user?.email || !user.regressionEmails) return null;
  if (!hasFeature(resolveEffectivePlan(user.plan, user.role), 'monitoring.alerts')) return null;
  return { to: user.email };
}
