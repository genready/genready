import { z } from 'zod';

/**
 * Where each AI prompt result sits on a report: prompt name to a placement
 * slug such as "after-scores". Bounded so the endpoint can't be used to park
 * arbitrary JSON on a report row.
 */
export const aiPromptPositionsSchema = z
  .record(z.string().min(1).max(200), z.string().min(1).max(64))
  .refine((positions) => Object.keys(positions).length <= 100, {
    message: 'Too many positions',
  });

interface Editor {
  id: string;
  role?: string | null;
}

/**
 * Whether this user may change a report. Reports are readable by anyone with
 * the link, so being able to load one says nothing about owning it.
 */
export function canEditReport(report: { userId: string | null }, user: Editor): boolean {
  if (user.role === 'admin') return true;
  return report.userId !== null && report.userId === user.id;
}
