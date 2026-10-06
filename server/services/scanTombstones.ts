/**
 * Deleted scans that must keep counting toward the daily fair-use cap.
 * Kept free of storage and usageService imports so both can use it.
 */

interface DeletedReportFacts {
  userId: string | null;
  fromCache: boolean;
  createdAt: Date | null;
}

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * The tombstone a deleted report leaves, or null when it would not count
 * toward today's cap anyway: cached, anonymous (capped by fingerprint), or
 * made on an earlier UTC day.
 */
export function deletedScanTombstoneFor(
  report: DeletedReportFacts,
  now: Date = new Date(),
): { userId: string; scannedAt: Date } | null {
  if (!report.userId || report.fromCache || !report.createdAt) return null;
  if (report.createdAt < startOfUtcDay(now)) return null;
  return { userId: report.userId, scannedAt: report.createdAt };
}
