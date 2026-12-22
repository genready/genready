import { securityLogs, type SecurityLog, type InsertSecurityLog } from '@shared/schemas/security';
import { db } from '../db';
import { redactSecretPath, redactSecretPathsDeep } from '@shared/redactSecretPath';
import { eq, desc, and, gte, or, inArray, sql, type SQL } from 'drizzle-orm';
import { securityLog as log } from '../utils/logger';

export type SecurityEventType =
  | 'login_failure'
  | 'login_success'
  | 'sql_injection'
  | 'xss_attempt'
  | 'csrf_attempt'
  | 'path_traversal'
  | 'rate_limit'
  | 'invalid_input'
  | 'unauthorized_access'
  | 'suspicious_activity'
  | 'brute_force'
  | 'session_hijack'
  | 'api_abuse'
  | 'file_upload'
  | 'command_injection'
  | 'xxe_attempt'
  | 'ldap_injection'
  | 'directory_listing'
  | 'forbidden_access'
  | 'malformed_request'
  | 'wp_account_request';

export type SeverityLevel = 'info' | 'warning' | 'error' | 'critical';

interface LogContext {
  ipAddress?: string;
  userId?: string;
  userAgent?: string;
  requestMethod?: string;
  requestPath?: string;
  requestBody?: any;
  requestHeaders?: any;
  responseStatus?: number;
  errorMessage?: string;
  metadata?: any;
  attackPattern?: string;
  threatScore?: number;
}

interface SecurityEvent extends LogContext {
  eventType: SecurityEventType;
  severity: SeverityLevel;
}

// Severity mapping for automatic severity assignment
const EVENT_SEVERITY_MAP: Record<SecurityEventType, SeverityLevel> = {
  login_failure: 'warning',
  login_success: 'info',
  sql_injection: 'critical',
  xss_attempt: 'critical',
  csrf_attempt: 'critical',
  path_traversal: 'critical',
  rate_limit: 'warning',
  invalid_input: 'info',
  unauthorized_access: 'error',
  suspicious_activity: 'warning',
  brute_force: 'error',
  session_hijack: 'critical',
  api_abuse: 'error',
  file_upload: 'warning',
  command_injection: 'critical',
  xxe_attempt: 'critical',
  ldap_injection: 'critical',
  directory_listing: 'warning',
  forbidden_access: 'error',
  malformed_request: 'warning',
  wp_account_request: 'info',
};

/**
 * The rows of a `db.execute()` result. The Neon driver returns an object with
 * the rows in `.rows`, not an array: reading it as an array threw
 * "(intermediate value) is not iterable" on every statistics call.
 */
function rowsOf(result: unknown): any[] {
  const rows = (result as { rows?: unknown })?.rows ?? result;
  return Array.isArray(rows) ? rows : [];
}

export class SecurityLogger {
  private logQueue: SecurityEvent[] = [];
  private flushInterval: NodeJS.Timeout | null = null;
  private readonly maxQueueSize = 100;
  private readonly flushIntervalMs = 30000; // 30 seconds
  private consecutiveFailures = 0;
  private readonly maxBackoffMs = 300_000; // 5 minutes max backoff

  constructor() {
    // Start auto-flush interval
    this.startAutoFlush();
  }

  // Start auto-flush interval with exponential backoff on repeated failures
  private startAutoFlush() {
    if (!this.flushInterval) {
      const intervalMs =
        this.consecutiveFailures > 0
          ? Math.min(
              this.flushIntervalMs * Math.pow(2, this.consecutiveFailures),
              this.maxBackoffMs,
            )
          : this.flushIntervalMs;
      this.flushInterval = setInterval(() => {
        this.flush().catch(console.error);
      }, intervalMs);
    }
  }

  // Stop auto-flush interval
  private stopAutoFlush() {
    if (this.flushInterval) {
      clearInterval(this.flushInterval);
      this.flushInterval = null;
    }
  }

  // Log a security event
  async log(event: SecurityEvent): Promise<void> {
    try {
      // Add to queue
      this.logQueue.push(event);

      // Flush if queue is full
      if (this.logQueue.length >= this.maxQueueSize) {
        await this.flush();
      }
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error logging security event');
    }
  }

  // Quick log methods for common events
  async logLoginFailure(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'login_failure',
      severity: EVENT_SEVERITY_MAP.login_failure,
      ...context,
    });
  }

  async logLoginSuccess(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'login_success',
      severity: EVENT_SEVERITY_MAP.login_success,
      ...context,
    });
  }

  async logSqlInjection(context: LogContext & { attackPattern: string }): Promise<void> {
    await this.log({
      eventType: 'sql_injection',
      severity: EVENT_SEVERITY_MAP.sql_injection,
      threatScore: 100,
      ...context,
    });
  }

  async logXssAttempt(context: LogContext & { attackPattern: string }): Promise<void> {
    await this.log({
      eventType: 'xss_attempt',
      severity: EVENT_SEVERITY_MAP.xss_attempt,
      threatScore: 90,
      ...context,
    });
  }

  async logRateLimit(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'rate_limit',
      severity: EVENT_SEVERITY_MAP.rate_limit,
      threatScore: 30,
      ...context,
    });
  }

  async logUnauthorizedAccess(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'unauthorized_access',
      severity: EVENT_SEVERITY_MAP.unauthorized_access,
      threatScore: 60,
      ...context,
    });
  }

  async logSuspiciousActivity(context: LogContext & { reason: string }): Promise<void> {
    await this.log({
      eventType: 'suspicious_activity',
      severity: EVENT_SEVERITY_MAP.suspicious_activity,
      threatScore: 50,
      metadata: { ...context.metadata, reason: context.reason },
      ...context,
    });
  }

  async logBruteForce(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'brute_force',
      severity: EVENT_SEVERITY_MAP.brute_force,
      threatScore: 80,
      ...context,
    });
  }

  // Flush queued logs to database
  async flush(): Promise<void> {
    if (this.logQueue.length === 0) return;

    const logsToFlush = [...this.logQueue];
    this.logQueue = [];

    try {
      const logsToInsert: InsertSecurityLog[] = logsToFlush.map((event) => ({
        eventType: event.eventType,
        severity: event.severity,
        ipAddress: event.ipAddress,
        userId: event.userId,
        userAgent: event.userAgent,
        requestMethod: event.requestMethod,
        requestPath: event.requestPath ? redactSecretPath(event.requestPath) : event.requestPath,
        requestBody: event.requestBody ? this.sanitizeRequestBody(event.requestBody) : null,
        requestHeaders: event.requestHeaders ? this.sanitizeHeaders(event.requestHeaders) : null,
        responseStatus: event.responseStatus,
        errorMessage: event.errorMessage
          ? redactSecretPath(event.errorMessage)
          : event.errorMessage,
        metadata: redactSecretPathsDeep(event.metadata),
        attackPattern: event.attackPattern,
        threatScore: event.threatScore,
      }));

      await db.insert(securityLogs).values(logsToInsert);
      // Reset backoff on success
      if (this.consecutiveFailures > 0) {
        this.consecutiveFailures = 0;
        this.stopAutoFlush();
        this.startAutoFlush();
        log.info('Security logger: DB connection restored, backoff reset');
      }
    } catch (error) {
      this.consecutiveFailures++;
      const errMsg = (error as any)?.message || '';
      // Only log every Nth failure to avoid log spam
      if (this.consecutiveFailures <= 3 || this.consecutiveFailures % 20 === 0) {
        log.error(
          { err: errMsg, failures: this.consecutiveFailures },
          'Error flushing security logs to database',
        );
      }
      // On quota/connection errors, drop the logs instead of re-queuing endlessly
      if (
        errMsg.includes('exceeded') ||
        errMsg.includes('quota') ||
        this.consecutiveFailures > 10
      ) {
        // Drop the logs — re-queuing just creates a growing memory leak
        log.warn(
          { dropped: logsToFlush.length, failures: this.consecutiveFailures },
          'Dropping security logs due to persistent DB failure',
        );
      } else {
        // Transient error — re-add to queue
        this.logQueue.unshift(...logsToFlush);
      }
      // Restart interval with backoff
      this.stopAutoFlush();
      this.startAutoFlush();
    }
  }

  // Sanitize request body to remove sensitive data
  private sanitizeRequestBody(body: any): any {
    if (!body) return null;

    const sensitiveFields = ['password', 'token', 'secret', 'apiKey', 'creditCard', 'ssn'];

    const sanitize = (obj: any): any => {
      if (typeof obj !== 'object' || obj === null) return obj;

      const sanitized: any = Array.isArray(obj) ? [] : {};

      for (const key in obj) {
        if (sensitiveFields.some((field) => key.toLowerCase().includes(field.toLowerCase()))) {
          sanitized[key] = '[REDACTED]';
        } else if (typeof obj[key] === 'object') {
          sanitized[key] = sanitize(obj[key]);
        } else {
          sanitized[key] = obj[key];
        }
      }

      return sanitized;
    };

    return sanitize(body);
  }

  // Sanitize headers to remove sensitive data
  private sanitizeHeaders(headers: any): any {
    if (!headers) return null;

    const sensitiveHeaders = ['authorization', 'cookie', 'x-api-key', 'x-auth-token'];
    const sanitized: any = {};

    for (const key in headers) {
      if (sensitiveHeaders.some((header) => key.toLowerCase() === header)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = headers[key];
      }
    }

    return sanitized;
  }

  // Get recent security logs
  async getRecentLogs(
    limit: number = 100,
    filters?: {
      severity?: SeverityLevel | SeverityLevel[];
      eventType?: SecurityEventType | SecurityEventType[];
      ipAddress?: string;
      userId?: string;
      sinceDate?: Date;
    },
  ): Promise<SecurityLog[]> {
    try {
      let query = db.select().from(securityLogs);

      const conditions = [];

      if (filters?.severity) {
        const severities = Array.isArray(filters.severity) ? filters.severity : [filters.severity];
        conditions.push(inArray(securityLogs.severity, severities));
      }

      if (filters?.eventType) {
        const eventTypes = Array.isArray(filters.eventType)
          ? filters.eventType
          : [filters.eventType];
        conditions.push(inArray(securityLogs.eventType, eventTypes));
      }

      if (filters?.ipAddress) {
        conditions.push(eq(securityLogs.ipAddress, filters.ipAddress));
      }

      if (filters?.userId) {
        conditions.push(eq(securityLogs.userId, filters.userId));
      }

      if (filters?.sinceDate) {
        conditions.push(gte(securityLogs.createdAt, filters.sinceDate));
      }

      if (conditions.length > 0) {
        query = query.where(and(...conditions)) as any;
      }

      const logs = await query.orderBy(desc(securityLogs.createdAt)).limit(limit);

      return logs;
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error fetching security logs');
      return [];
    }
  }

  // Get security statistics
  async getStatistics(sinceDate?: Date): Promise<{
    totalEvents: number;
    eventsBySeverity: Record<SeverityLevel, number>;
    eventsByType: Record<string, number>;
    topIpAddresses: Array<{ ipAddress: string; count: number }>;
    topUsers: Array<{ userId: string; count: number }>;
    averageThreatScore: number;
  }> {
    try {
      // One WHERE clause per query: the date (if any) AND the query's own condition.
      const since = sinceDate ? sql`created_at >= ${sinceDate}` : undefined;
      const where = (...conditions: Array<SQL | undefined>): SQL => {
        const all = and(since, ...conditions);
        return all ? sql`WHERE ${all}` : sql``;
      };

      // Single aggregation query instead of fetching all rows
      const [totals] = rowsOf(
        await db.execute(sql`
        SELECT
          count(*)::int AS total_events,
          count(*) FILTER (WHERE severity = 'info')::int AS info_count,
          count(*) FILTER (WHERE severity = 'warning')::int AS warning_count,
          count(*) FILTER (WHERE severity = 'error')::int AS error_count,
          count(*) FILTER (WHERE severity = 'critical')::int AS critical_count,
          coalesce(avg(threat_score) FILTER (WHERE threat_score IS NOT NULL), 0)::float AS avg_threat_score
        FROM security_logs ${where()}
      `),
      );

      // Event types — small grouped result
      const typeRows = rowsOf(
        await db.execute(sql`
        SELECT event_type, count(*)::int AS cnt
        FROM security_logs ${where()}
        GROUP BY event_type
      `),
      );
      const eventsByType: Record<string, number> = {};
      for (const r of typeRows) eventsByType[r.event_type] = r.cnt;

      // Top IPs — max 10 rows
      const ipRows = rowsOf(
        await db.execute(sql`
        SELECT ip_address, count(*)::int AS cnt
        FROM security_logs ${where(sql`ip_address IS NOT NULL`)}
        GROUP BY ip_address ORDER BY cnt DESC LIMIT 10
      `),
      );

      // Top users — max 10 rows
      const userRows = rowsOf(
        await db.execute(sql`
        SELECT user_id, count(*)::int AS cnt
        FROM security_logs ${where(sql`user_id IS NOT NULL`)}
        GROUP BY user_id ORDER BY cnt DESC LIMIT 10
      `),
      );

      return {
        totalEvents: totals?.total_events || 0,
        eventsBySeverity: {
          info: totals?.info_count || 0,
          warning: totals?.warning_count || 0,
          error: totals?.error_count || 0,
          critical: totals?.critical_count || 0,
        },
        eventsByType,
        topIpAddresses: (ipRows || []).map((r: any) => ({ ipAddress: r.ip_address, count: r.cnt })),
        topUsers: (userRows || []).map((r: any) => ({ userId: r.user_id, count: r.cnt })),
        averageThreatScore: totals?.avg_threat_score || 0,
      };
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error getting security statistics');
      return {
        totalEvents: 0,
        eventsBySeverity: { info: 0, warning: 0, error: 0, critical: 0 },
        eventsByType: {},
        topIpAddresses: [],
        topUsers: [],
        averageThreatScore: 0,
      };
    }
  }

  // Mark logs as resolved
  async markResolved(logIds: string[], resolvedBy: string): Promise<void> {
    try {
      await db
        .update(securityLogs)
        .set({
          isResolved: true,
          resolvedAt: new Date(),
          resolvedBy,
        })
        .where(inArray(securityLogs.id, logIds));
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error marking logs as resolved');
    }
  }

  // Clean up old logs
  async cleanupOldLogs(daysToKeep: number = 90): Promise<number> {
    try {
      const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);

      // Count logs to be deleted
      const logsToDelete = await db
        .select()
        .from(securityLogs)
        .where(and(gte(securityLogs.createdAt, cutoffDate), eq(securityLogs.isResolved, true)));

      if (logsToDelete.length > 0) {
        // Delete old resolved logs
        await db
          .delete(securityLogs)
          .where(and(gte(securityLogs.createdAt, cutoffDate), eq(securityLogs.isResolved, true)));
      }

      return logsToDelete.length;
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error cleaning up old logs');
      return 0;
    }
  }

  // Shutdown the logger
  async shutdown(): Promise<void> {
    this.stopAutoFlush();
    await this.flush();
  }
}

// Export singleton instance
export const securityLogger = new SecurityLogger();
// ============================================================
// Compatibility exports (consolidated from utils/securityLogger.ts)
// These bridge the utils-style API into the services logger
// ============================================================

import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

/**
 * Express middleware for automatic high-risk request logging.
 * Replaces the equivalent from utils/securityLogger.ts.
 */
export const securityLoggingMiddleware = (
  req: Request & { user?: any },
  _res: Response,
  next: NextFunction,
): void => {
  const requestId = crypto.randomUUID();
  (req as any).securityContext = {
    requestId,
    startTime: Date.now(),
  };

  const highRiskPaths = [
    '/api/auth/login',
    '/api/auth/register',
    '/api/admin',
    '/api/auth/reset-password',
  ];
  if (highRiskPaths.some((p) => req.path.startsWith(p))) {
    securityLogger
      .log({
        eventType: 'suspicious_activity',
        severity: 'info',
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        requestMethod: req.method,
        requestPath: req.path,
        metadata: { requestId, note: 'high-risk endpoint accessed' },
      })
      .catch(() => {});
  }

  next();
};

/**
 * Log an input validation failure.
 * Replaces logValidationFailure from utils/securityLogger.ts.
 */
export const logValidationFailure = (
  type: string,
  field: string,
  value: unknown,
  ip?: string,
  userId?: string,
): void => {
  const sanitizedValue =
    typeof value === 'string' && value.length > 100
      ? value.substring(0, 100) + '...'
      : typeof value === 'object'
        ? '[Object]'
        : value;

  securityLogger
    .log({
      eventType: 'invalid_input',
      severity: 'warning',
      ipAddress: ip,
      userId,
      metadata: { field, type, value: sanitizedValue },
    })
    .catch(() => {});
};
