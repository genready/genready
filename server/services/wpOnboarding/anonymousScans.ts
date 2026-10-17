import type { AnalysisReport } from '@shared/schemas/reports';
import {
  findAnonymousScanTokenHash,
  insertAnonymousScan,
  loadAnonymousScanReport,
  scanTokenCutoff,
} from './anonymousScanStore';
import { SCAN_TOKEN_RE, hashScanToken, newScanToken, tokenMatchesHash } from './scanTokens';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The token appears only in the return value. It is never stored or logged. */
export async function startAnonymousScan(input: {
  url: string;
  host: string;
  pluginVersion: string;
}): Promise<{ scanId: string; scanToken: string }> {
  const scanToken = newScanToken();
  const scanId = await insertAnonymousScan({ ...input, tokenHash: hashScanToken(scanToken) });
  return { scanId, scanToken };
}

/**
 * The report for a scan ID and its token, or null. Every failure is the same
 * null, so the route gives one 404 (the no-probe rule of spec 5.4).
 */
export async function readAnonymousScan(
  scanId: string,
  token: string | null,
  now: Date = new Date(),
): Promise<AnalysisReport | null> {
  if (!UUID_RE.test(scanId) || !token || !SCAN_TOKEN_RE.test(token)) return null;
  const cutoff = scanTokenCutoff(now);
  const tokenHash = await findAnonymousScanTokenHash(scanId, cutoff);
  if (!tokenHash || !tokenMatchesHash(token, tokenHash)) return null;
  return loadAnonymousScanReport(scanId, cutoff);
}
