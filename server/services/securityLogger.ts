import { securityLogs, type SecurityLog, type InsertSecurityLog } from "@shared/schema";
import { db } from "../db";
import { eq, desc, and, gte, or, inArray } from "drizzle-orm";
import { securityLog as log } from "../utils/logger";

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
  | 'malformed_request';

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
  malformed_request: 'warning'
};

export class SecurityLogger {
  private logQueue: SecurityEvent[] = [];
  private flushInterval: NodeJS.Timeout | null = null;
  private readonly maxQueueSize = 100;
  private readonly flushIntervalMs = 5000; // 5 seconds

  constructor() {
    // Start auto-flush interval
    this.startAutoFlush();
  }

  // Start auto-flush interval
  private startAutoFlush() {
    if (!this.flushInterval) {
      this.flushInterval = setInterval(() => {
        this.flush().catch(console.error);
      }, this.flushIntervalMs);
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
      ...context
    });
  }

  async logLoginSuccess(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'login_success',
      severity: EVENT_SEVERITY_MAP.login_success,
      ...context
    });
  }

  async logSqlInjection(context: LogContext & { attackPattern: string }): Promise<void> {
    await this.log({
      eventType: 'sql_injection',
      severity: EVENT_SEVERITY_MAP.sql_injection,
      threatScore: 100,
      ...context
    });
  }

  async logXssAttempt(context: LogContext & { attackPattern: string }): Promise<void> {
    await this.log({
      eventType: 'xss_attempt',
      severity: EVENT_SEVERITY_MAP.xss_attempt,
      threatScore: 90,
      ...context
    });
  }

  async logRateLimit(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'rate_limit',
      severity: EVENT_SEVERITY_MAP.rate_limit,
      threatScore: 30,
      ...context
    });
  }

  async logUnauthorizedAccess(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'unauthorized_access',
      severity: EVENT_SEVERITY_MAP.unauthorized_access,
      threatScore: 60,
      ...context
    });
  }

  async logSuspiciousActivity(context: LogContext & { reason: string }): Promise<void> {
    await this.log({
      eventType: 'suspicious_activity',
      severity: EVENT_SEVERITY_MAP.suspicious_activity,
      threatScore: 50,
      metadata: { ...context.metadata, reason: context.reason },
      ...context
    });
  }

  async logBruteForce(context: LogContext): Promise<void> {
    await this.log({
      eventType: 'brute_force',
      severity: EVENT_SEVERITY_MAP.brute_force,
      threatScore: 80,
      ...context
    });
  }

  // Flush queued logs to database
  async flush(): Promise<void> {
    if (this.logQueue.length === 0) return;

    const logsToFlush = [...this.logQueue];
    this.logQueue = [];

    try {
      const logsToInsert: InsertSecurityLog[] = logsToFlush.map(event => ({
        eventType: event.eventType,
        severity: event.severity,
        ipAddress: event.ipAddress,
        userId: event.userId,
        userAgent: event.userAgent,
        requestMethod: event.requestMethod,
        requestPath: event.requestPath,
        requestBody: event.requestBody ? this.sanitizeRequestBody(event.requestBody) : null,
        requestHeaders: event.requestHeaders ? this.sanitizeHeaders(event.requestHeaders) : null,
        responseStatus: event.responseStatus,
        errorMessage: event.errorMessage,
        metadata: event.metadata,
        attackPattern: event.attackPattern,
        threatScore: event.threatScore
      }));

      await db.insert(securityLogs).values(logsToInsert);
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error flushing security logs to database');
      // Re-add logs to queue on failure
      this.logQueue.unshift(...logsToFlush);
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
        if (sensitiveFields.some(field => key.toLowerCase().includes(field.toLowerCase()))) {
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
      if (sensitiveHeaders.some(header => key.toLowerCase() === header)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = headers[key];
      }
    }
    
    return sanitized;
  }

  // Get recent security logs
  async getRecentLogs(limit: number = 100, filters?: {
    severity?: SeverityLevel | SeverityLevel[];
    eventType?: SecurityEventType | SecurityEventType[];
    ipAddress?: string;
    userId?: string;
    sinceDate?: Date;
  }): Promise<SecurityLog[]> {
    try {
      let query = db.select().from(securityLogs);
      
      const conditions = [];
      
      if (filters?.severity) {
        const severities = Array.isArray(filters.severity) ? filters.severity : [filters.severity];
        conditions.push(inArray(securityLogs.severity, severities));
      }
      
      if (filters?.eventType) {
        const eventTypes = Array.isArray(filters.eventType) ? filters.eventType : [filters.eventType];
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
      
      const logs = await query
        .orderBy(desc(securityLogs.createdAt))
        .limit(limit);
      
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
      let query = db.select().from(securityLogs);
      
      if (sinceDate) {
        query = query.where(gte(securityLogs.createdAt, sinceDate)) as any;
      }
      
      const logs = await query;
      
      const stats = {
        totalEvents: logs.length,
        eventsBySeverity: { info: 0, warning: 0, error: 0, critical: 0 } as Record<SeverityLevel, number>,
        eventsByType: {} as Record<string, number>,
        topIpAddresses: [] as Array<{ ipAddress: string; count: number }>,
        topUsers: [] as Array<{ userId: string; count: number }>,
        averageThreatScore: 0
      };
      
      const ipCounts: Record<string, number> = {};
      const userCounts: Record<string, number> = {};
      let totalThreatScore = 0;
      let threatScoreCount = 0;
      
      logs.forEach(log => {
        // Count by severity
        stats.eventsBySeverity[log.severity as SeverityLevel]++;
        
        // Count by type
        stats.eventsByType[log.eventType] = (stats.eventsByType[log.eventType] || 0) + 1;
        
        // Count by IP
        if (log.ipAddress) {
          ipCounts[log.ipAddress] = (ipCounts[log.ipAddress] || 0) + 1;
        }
        
        // Count by user
        if (log.userId) {
          userCounts[log.userId] = (userCounts[log.userId] || 0) + 1;
        }
        
        // Sum threat scores
        if (log.threatScore != null) {
          totalThreatScore += log.threatScore;
          threatScoreCount++;
        }
      });
      
      // Get top IPs
      stats.topIpAddresses = Object.entries(ipCounts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 10)
        .map(([ipAddress, count]) => ({ ipAddress, count }));
      
      // Get top users
      stats.topUsers = Object.entries(userCounts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 10)
        .map(([userId, count]) => ({ userId, count }));
      
      // Calculate average threat score
      stats.averageThreatScore = threatScoreCount > 0 ? totalThreatScore / threatScoreCount : 0;
      
      return stats;
    } catch (error) {
      log.error({ err: (error as any)?.message }, 'Error getting security statistics');
      return {
        totalEvents: 0,
        eventsBySeverity: { info: 0, warning: 0, error: 0, critical: 0 },
        eventsByType: {},
        topIpAddresses: [],
        topUsers: [],
        averageThreatScore: 0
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
          resolvedBy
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
        .where(and(
          gte(securityLogs.createdAt, cutoffDate),
          eq(securityLogs.isResolved, true)
        ));
      
      if (logsToDelete.length > 0) {
        // Delete old resolved logs
        await db
          .delete(securityLogs)
          .where(and(
            gte(securityLogs.createdAt, cutoffDate),
            eq(securityLogs.isResolved, true)
          ));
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
  next: NextFunction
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
  if (highRiskPaths.some(p => req.path.startsWith(p))) {
    securityLogger.log({
      eventType: 'suspicious_activity',
      severity: 'info',
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      requestMethod: req.method,
      requestPath: req.path,
      metadata: { requestId, note: 'high-risk endpoint accessed' },
    }).catch(() => {});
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
  userId?: string
): void => {
  const sanitizedValue =
    typeof value === 'string' && value.length > 100
      ? value.substring(0, 100) + '...'
      : typeof value === 'object'
      ? '[Object]'
      : value;

  securityLogger.log({
    eventType: 'invalid_input',
    severity: 'warning',
    ipAddress: ip,
    userId,
    metadata: { field, type, value: sanitizedValue },
  }).catch(() => {});
};
