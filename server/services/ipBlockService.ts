import { ipBlocks, type IpBlock, type InsertIpBlock } from '@shared/schemas/security';
import { db } from '../db';
import { redactSecretPathsDeep } from '@shared/redactSecretPath';
import { eq, sql, and, or, gte, lte } from 'drizzle-orm';

interface ViolationRecord {
  timestamp: Date;
  type: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  details?: any;
}

interface BlockingConfig {
  maxViolations: {
    low: number;
    medium: number;
    high: number;
    critical: number;
  };
  blockDuration: {
    temporary: number; // Hours
    permanent: number; // Days (or null for infinite)
  };
  autoBlockThreshold: number; // Total severity score to auto-block
}

// Only the 'unknown' sentinel is exempt from auto-blocking. This is the value
// that getClientIp() returns when it cannot resolve a real client IP — which
// happens for loopback/internal traffic (prerender temp server, health checks)
// but CANNOT be produced by any client-controlled header. Literal loopback IPs
// like 127.0.0.1 are deliberately NOT exempt here because they can be spoofed
// via request headers if the client IP logic ever trusts them again.
function isExemptFromBlocking(ipAddress: string): boolean {
  return ipAddress === 'unknown';
}

// Load configuration from environment variables with defaults
const DEFAULT_CONFIG: BlockingConfig = {
  maxViolations: {
    low: parseInt(process.env.MAX_VIOLATIONS_LOW || '100'),
    medium: parseInt(process.env.MAX_VIOLATIONS_MEDIUM || '50'),
    high: parseInt(process.env.MAX_VIOLATIONS_HIGH || '20'),
    critical: parseInt(process.env.MAX_VIOLATIONS_CRITICAL || '10'),
  },
  blockDuration: {
    temporary: parseInt(process.env.BLOCK_DURATION_TEMP || '24'), // hours
    permanent: parseInt(process.env.BLOCK_DURATION_PERM || '720'), // 30 days
  },
  autoBlockThreshold: parseInt(process.env.AUTO_BLOCK_THRESHOLD || '1000'),
};

export class IpBlockService {
  private config: BlockingConfig;

  constructor(config?: Partial<BlockingConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  // Get IP blocking status
  async checkIpBlocked(ipAddress: string): Promise<{
    isBlocked: boolean;
    reason?: string;
    blockedUntil?: Date;
  }> {
    // Never block loopback or unresolvable IPs — these are internal/prerender traffic
    if (isExemptFromBlocking(ipAddress)) {
      return { isBlocked: false };
    }
    try {
      const [ipBlock] = await db
        .select()
        .from(ipBlocks)
        .where(eq(ipBlocks.ipAddress, ipAddress))
        .limit(1);

      if (!ipBlock || !ipBlock.isBlocked) {
        return { isBlocked: false };
      }

      // Check if temporary block has expired
      if (ipBlock.blockedUntil) {
        const blockedUntil = new Date(ipBlock.blockedUntil);
        if (blockedUntil < new Date()) {
          // Block expired, unblock the IP
          await this.unblockIp(ipAddress);
          return { isBlocked: false };
        }
      }

      return {
        isBlocked: true,
        reason: ipBlock.blockedReason || 'IP has been blocked',
        blockedUntil: ipBlock.blockedUntil ? new Date(ipBlock.blockedUntil) : undefined,
      };
    } catch (error) {
      console.error('Error checking IP block status:', error);
      // In case of error, don't block (fail open)
      return { isBlocked: false };
    }
  }

  // Record a violation for an IP
  async recordViolation(
    ipAddress: string,
    violationType: string,
    severity: 'low' | 'medium' | 'high' | 'critical',
    details?: any,
  ): Promise<{ blocked: boolean; ipBlock: IpBlock }> {
    // Do not record violations for loopback or unresolvable IPs
    if (isExemptFromBlocking(ipAddress)) {
      return { blocked: false, ipBlock: {} as IpBlock };
    }
    try {
      const violation: ViolationRecord = {
        timestamp: new Date(),
        type: violationType,
        severity,
        details: redactSecretPathsDeep(details),
      };

      // Get or create IP record
      let [ipBlock] = await db
        .select()
        .from(ipBlocks)
        .where(eq(ipBlocks.ipAddress, ipAddress))
        .limit(1);

      const now = new Date();

      if (!ipBlock) {
        // Create new IP record
        const [newIpBlock] = await db
          .insert(ipBlocks)
          .values({
            ipAddress,
            violations: JSON.stringify([violation]),
            firstViolationAt: now,
            lastViolationAt: now,
            violationCount: 1,
            severity: severity,
          })
          .returning();

        ipBlock = newIpBlock;
      } else {
        // Update existing record
        const violations = (
          typeof ipBlock.violations === 'string'
            ? JSON.parse(ipBlock.violations || '[]')
            : (ipBlock.violations as any) || []
        ) as ViolationRecord[];
        violations.push(violation);

        // Keep only last 100 violations
        const recentViolations = violations.slice(-100);

        const violationCount = (ipBlock.violationCount || 0) + 1;

        // Calculate severity score
        const severityScore = this.calculateSeverityScore(recentViolations);
        const overallSeverity = this.determineOverallSeverity(severityScore);

        // Check if should auto-block
        const shouldBlock = this.shouldAutoBlock(recentViolations, severityScore);

        const updates: Partial<IpBlock> = {
          violations: JSON.stringify(recentViolations) as any,
          lastViolationAt: now,
          violationCount: violationCount,
          severity: overallSeverity,
          updatedAt: now,
        };

        if (shouldBlock && !ipBlock.isBlocked) {
          const blockDuration =
            severity === 'critical'
              ? this.config.blockDuration.permanent
              : this.config.blockDuration.temporary;

          updates.isBlocked = true;
          updates.blockedAt = now;
          updates.blockedUntil = blockDuration
            ? new Date(now.getTime() + blockDuration * 60 * 60 * 1000)
            : null;
          updates.blockedReason = `Auto-blocked: Too many ${severity} violations (${violationCount} total)`;
        }

        const [updatedIpBlock] = await db
          .update(ipBlocks)
          .set(updates)
          .where(eq(ipBlocks.id, ipBlock.id))
          .returning();

        ipBlock = updatedIpBlock;
      }

      return {
        blocked: ipBlock.isBlocked,
        ipBlock,
      };
    } catch (error) {
      console.error('Error recording violation:', error);
      throw error;
    }
  }

  // Calculate severity score from violations
  private calculateSeverityScore(violations: ViolationRecord[]): number {
    const severityWeights = {
      low: 10,
      medium: 25,
      high: 50,
      critical: 100,
    };

    return violations.reduce((score, v) => {
      // Recent violations count more
      const ageInHours =
        (new Date().getTime() - new Date(v.timestamp).getTime()) / (1000 * 60 * 60);
      const recencyMultiplier = ageInHours < 1 ? 2 : ageInHours < 24 ? 1.5 : 1;

      return score + severityWeights[v.severity] * recencyMultiplier;
    }, 0);
  }

  // Determine overall severity based on score - Higher thresholds to reduce false positives
  private determineOverallSeverity(score: number): 'low' | 'medium' | 'high' | 'critical' {
    if (score >= 2000) return 'critical'; // Increased from 500
    if (score >= 1000) return 'high'; // Increased from 200
    if (score >= 500) return 'medium'; // Increased from 50
    return 'low';
  }

  // Check if IP should be auto-blocked
  private shouldAutoBlock(violations: ViolationRecord[], severityScore: number): boolean {
    // Count violations by severity in last 24 hours
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentViolations = violations.filter((v) => new Date(v.timestamp) > dayAgo);

    const counts = {
      low: 0,
      medium: 0,
      high: 0,
      critical: 0,
    };

    recentViolations.forEach((v) => {
      counts[v.severity]++;
    });

    // Check against max violations config
    if (counts.critical >= this.config.maxViolations.critical) return true;
    if (counts.high >= this.config.maxViolations.high) return true;
    if (counts.medium >= this.config.maxViolations.medium) return true;
    if (counts.low >= this.config.maxViolations.low) return true;

    // Check overall severity score
    return severityScore >= this.config.autoBlockThreshold;
  }

  // Manually block an IP
  async blockIp(
    ipAddress: string,
    reason: string,
    duration?: number, // hours, null for permanent
    adminUserId?: string,
  ): Promise<IpBlock> {
    try {
      const now = new Date();
      const blockedUntil = duration ? new Date(now.getTime() + duration * 60 * 60 * 1000) : null;

      const [ipBlock] = await db
        .select()
        .from(ipBlocks)
        .where(eq(ipBlocks.ipAddress, ipAddress))
        .limit(1);

      if (ipBlock) {
        // Update existing record
        const [updatedIpBlock] = await db
          .update(ipBlocks)
          .set({
            isBlocked: true,
            blockedAt: now,
            blockedUntil,
            blockedReason: reason,
            notes: adminUserId ? `Blocked by admin: ${adminUserId}` : ipBlock.notes,
            updatedAt: now,
          })
          .where(eq(ipBlocks.id, ipBlock.id))
          .returning();

        return updatedIpBlock;
      } else {
        // Create new blocked record
        const [newIpBlock] = await db
          .insert(ipBlocks)
          .values({
            ipAddress,
            isBlocked: true,
            blockedAt: now,
            blockedUntil,
            blockedReason: reason,
            notes: adminUserId ? `Blocked by admin: ${adminUserId}` : null,
            severity: 'high',
          })
          .returning();

        return newIpBlock;
      }
    } catch (error) {
      console.error('Error blocking IP:', error);
      throw error;
    }
  }

  // Unblock an IP
  async unblockIp(ipAddress: string, adminUserId?: string): Promise<void> {
    try {
      await db
        .update(ipBlocks)
        .set({
          isBlocked: false,
          blockedAt: null,
          blockedUntil: null,
          blockedReason: null,
          notes: adminUserId ? `Unblocked by admin: ${adminUserId}` : null,
          updatedAt: new Date(),
        })
        .where(eq(ipBlocks.ipAddress, ipAddress));
    } catch (error) {
      console.error('Error unblocking IP:', error);
      throw error;
    }
  }

  // Get all blocked IPs
  async getBlockedIps(includeExpired: boolean = false): Promise<IpBlock[]> {
    try {
      const query = db.select().from(ipBlocks).where(eq(ipBlocks.isBlocked, true));

      const blockedIps = await query;

      if (!includeExpired) {
        const now = new Date();
        return blockedIps.filter((ip) => {
          if (!ip.blockedUntil) return true; // Permanent block
          return new Date(ip.blockedUntil) > now;
        });
      }

      return blockedIps;
    } catch (error) {
      console.error('Error getting blocked IPs:', error);
      return [];
    }
  }

  // Get IP details including violations
  async getIpDetails(ipAddress: string): Promise<IpBlock | null> {
    try {
      const [ipBlock] = await db
        .select()
        .from(ipBlocks)
        .where(eq(ipBlocks.ipAddress, ipAddress))
        .limit(1);

      return ipBlock || null;
    } catch (error) {
      console.error('Error getting IP details:', error);
      return null;
    }
  }

  // Clean up old violation records
  async cleanupOldViolations(daysToKeep: number = 30): Promise<number> {
    try {
      const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);

      // Get all IP records
      const ipRecords = await db.select().from(ipBlocks);

      let cleanedCount = 0;

      for (const ipRecord of ipRecords) {
        const violations = (
          typeof ipRecord.violations === 'string'
            ? JSON.parse(ipRecord.violations || '[]')
            : (ipRecord.violations as any) || []
        ) as ViolationRecord[];
        const recentViolations = violations.filter((v) => new Date(v.timestamp) > cutoffDate);

        if (recentViolations.length < violations.length) {
          await db
            .update(ipBlocks)
            .set({
              violations: JSON.stringify(recentViolations) as any,
              violationCount: recentViolations.length,
              updatedAt: new Date(),
            })
            .where(eq(ipBlocks.id, ipRecord.id));

          cleanedCount++;
        }
      }

      return cleanedCount;
    } catch (error) {
      console.error('Error cleaning up violations:', error);
      return 0;
    }
  }

  // Get statistics about blocked IPs and violations
  async getStatistics(): Promise<{
    totalBlocked: number;
    temporaryBlocks: number;
    permanentBlocks: number;
    totalViolations: number;
    violationsBySeverity: Record<string, number>;
  }> {
    try {
      const allRecords = await db.select().from(ipBlocks);
      const now = new Date();

      const stats = {
        totalBlocked: 0,
        temporaryBlocks: 0,
        permanentBlocks: 0,
        totalViolations: 0,
        violationsBySeverity: {
          low: 0,
          medium: 0,
          high: 0,
          critical: 0,
        },
      };

      allRecords.forEach((record) => {
        if (record.isBlocked) {
          if (record.blockedUntil && new Date(record.blockedUntil) > now) {
            stats.totalBlocked++;
            stats.temporaryBlocks++;
          } else if (!record.blockedUntil) {
            stats.totalBlocked++;
            stats.permanentBlocks++;
          }
        }

        const violations = (
          typeof record.violations === 'string'
            ? JSON.parse(record.violations || '[]')
            : (record.violations as any) || []
        ) as ViolationRecord[];
        stats.totalViolations += violations.length;

        violations.forEach((v) => {
          if (v.severity in stats.violationsBySeverity) {
            stats.violationsBySeverity[v.severity]++;
          }
        });
      });

      return stats;
    } catch (error) {
      console.error('Error getting statistics:', error);
      return {
        totalBlocked: 0,
        temporaryBlocks: 0,
        permanentBlocks: 0,
        totalViolations: 0,
        violationsBySeverity: { low: 0, medium: 0, high: 0, critical: 0 },
      };
    }
  }
}

// Export singleton instance
export const ipBlockService = new IpBlockService();
