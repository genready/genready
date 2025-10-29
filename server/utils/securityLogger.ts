import fs from 'fs';
import path from 'path';
import { Request } from 'express';
import crypto from 'crypto';

// Log levels
export enum SecurityLogLevel {
  INFO = 'INFO',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  CRITICAL = 'CRITICAL',
  ALERT = 'ALERT'
}

// Security event types
export enum SecurityEventType {
  // Authentication events
  LOGIN_SUCCESS = 'LOGIN_SUCCESS',
  LOGIN_FAILED = 'LOGIN_FAILED',
  LOGOUT = 'LOGOUT',
  PASSWORD_RESET_REQUEST = 'PASSWORD_RESET_REQUEST',
  PASSWORD_RESET_SUCCESS = 'PASSWORD_RESET_SUCCESS',
  PASSWORD_RESET_FAILED = 'PASSWORD_RESET_FAILED',
  REGISTRATION_SUCCESS = 'REGISTRATION_SUCCESS',
  REGISTRATION_FAILED = 'REGISTRATION_FAILED',
  SESSION_EXPIRED = 'SESSION_EXPIRED',
  
  // Authorization events
  UNAUTHORIZED_ACCESS = 'UNAUTHORIZED_ACCESS',
  FORBIDDEN_ACCESS = 'FORBIDDEN_ACCESS',
  PRIVILEGE_ESCALATION_ATTEMPT = 'PRIVILEGE_ESCALATION_ATTEMPT',
  
  // Validation events
  INPUT_VALIDATION_FAILED = 'INPUT_VALIDATION_FAILED',
  XSS_ATTEMPT_DETECTED = 'XSS_ATTEMPT_DETECTED',
  SQL_INJECTION_ATTEMPT = 'SQL_INJECTION_ATTEMPT',
  PATH_TRAVERSAL_ATTEMPT = 'PATH_TRAVERSAL_ATTEMPT',
  COMMAND_INJECTION_ATTEMPT = 'COMMAND_INJECTION_ATTEMPT',
  FILE_UPLOAD_VIOLATION = 'FILE_UPLOAD_VIOLATION',
  REQUEST_SIZE_VIOLATION = 'REQUEST_SIZE_VIOLATION',
  OBJECT_DEPTH_VIOLATION = 'OBJECT_DEPTH_VIOLATION',
  
  // Rate limiting events
  RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED',
  BRUTE_FORCE_ATTEMPT = 'BRUTE_FORCE_ATTEMPT',
  DDOS_PATTERN_DETECTED = 'DDOS_PATTERN_DETECTED',
  
  // Security threats
  MALWARE_DETECTED = 'MALWARE_DETECTED',
  SUSPICIOUS_FILE_UPLOAD = 'SUSPICIOUS_FILE_UPLOAD',
  CSRF_TOKEN_MISMATCH = 'CSRF_TOKEN_MISMATCH',
  CAPTCHA_VERIFICATION_FAILED = 'CAPTCHA_VERIFICATION_FAILED',
  
  // System events
  SECURITY_CONFIG_CHANGED = 'SECURITY_CONFIG_CHANGED',
  ADMIN_ACTION = 'ADMIN_ACTION',
  DATABASE_ERROR = 'DATABASE_ERROR',
  CRITICAL_ERROR = 'CRITICAL_ERROR',
}

// Security log entry interface
export interface SecurityLogEntry {
  timestamp: Date;
  level: SecurityLogLevel;
  eventType: SecurityEventType;
  message: string;
  userId?: string;
  username?: string;
  ip?: string;
  userAgent?: string;
  requestId?: string;
  path?: string;
  method?: string;
  details?: any;
  stackTrace?: string;
  fingerprint?: string;
}

// Log storage configuration
const LOG_CONFIG = {
  logDir: process.env.LOG_DIR || '/tmp/security_logs',
  maxFileSize: 10 * 1024 * 1024, // 10MB
  maxFiles: 10,
  rotationInterval: 24 * 60 * 60 * 1000, // Daily
  format: 'json' as 'json' | 'text',
  enableConsole: process.env.NODE_ENV !== 'production',
  enableFile: true,
  enableRemote: false, // Set to true if using remote logging service
  remoteEndpoint: process.env.SECURITY_LOG_ENDPOINT,
  alertThreshold: SecurityLogLevel.CRITICAL,
};

// Create log directory if it doesn't exist
if (LOG_CONFIG.enableFile) {
  try {
    if (!fs.existsSync(LOG_CONFIG.logDir)) {
      fs.mkdirSync(LOG_CONFIG.logDir, { recursive: true });
    }
  } catch (error) {
    console.error('Failed to create log directory:', error);
    LOG_CONFIG.enableFile = false;
  }
}

// Generate request fingerprint for tracking
const generateRequestFingerprint = (req: Request): string => {
  const data = [
    req.ip,
    req.headers['user-agent'],
    req.headers['accept-language'],
    req.headers['accept-encoding'],
    req.method,
    req.path
  ].join('|');
  
  return crypto.createHash('sha256').update(data).digest('hex').substring(0, 16);
};

// Format log entry
const formatLogEntry = (entry: SecurityLogEntry): string => {
  if (LOG_CONFIG.format === 'json') {
    return JSON.stringify(entry);
  }
  
  // Text format
  const parts = [
    entry.timestamp.toISOString(),
    `[${entry.level}]`,
    `[${entry.eventType}]`,
    entry.message,
    entry.userId ? `User:${entry.userId}` : '',
    entry.ip ? `IP:${entry.ip}` : '',
    entry.path ? `Path:${entry.path}` : '',
  ].filter(Boolean);
  
  return parts.join(' | ');
};

// Get current log file path
const getCurrentLogFile = (): string => {
  const date = new Date();
  const filename = `security_${date.getFullYear()}_${String(date.getMonth() + 1).padStart(2, '0')}_${String(date.getDate()).padStart(2, '0')}.log`;
  return path.join(LOG_CONFIG.logDir, filename);
};

// Write to log file
const writeToFile = (entry: SecurityLogEntry): void => {
  if (!LOG_CONFIG.enableFile) return;
  
  try {
    const logFile = getCurrentLogFile();
    const logLine = formatLogEntry(entry) + '\n';
    
    // Check file size and rotate if needed
    if (fs.existsSync(logFile)) {
      const stats = fs.statSync(logFile);
      if (stats.size > LOG_CONFIG.maxFileSize) {
        // Rotate log file
        const timestamp = Date.now();
        fs.renameSync(logFile, `${logFile}.${timestamp}`);
        
        // Clean up old files
        cleanupOldLogs();
      }
    }
    
    fs.appendFileSync(logFile, logLine);
  } catch (error) {
    console.error('Failed to write to log file:', error);
  }
};

// Clean up old log files
const cleanupOldLogs = (): void => {
  try {
    const files = fs.readdirSync(LOG_CONFIG.logDir)
      .filter(file => file.startsWith('security_'))
      .map(file => ({
        name: file,
        path: path.join(LOG_CONFIG.logDir, file),
        mtime: fs.statSync(path.join(LOG_CONFIG.logDir, file)).mtime
      }))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
    
    // Keep only the most recent files
    if (files.length > LOG_CONFIG.maxFiles) {
      files.slice(LOG_CONFIG.maxFiles).forEach(file => {
        fs.unlinkSync(file.path);
      });
    }
  } catch (error) {
    console.error('Failed to clean up old logs:', error);
  }
};

// Send to remote logging service
const sendToRemote = async (entry: SecurityLogEntry): Promise<void> => {
  if (!LOG_CONFIG.enableRemote || !LOG_CONFIG.remoteEndpoint) return;
  
  try {
    // Implementation would depend on your logging service
    // Example: Send to ELK stack, Splunk, DataDog, etc.
    await fetch(LOG_CONFIG.remoteEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(entry)
    });
  } catch (error) {
    console.error('Failed to send log to remote service:', error);
  }
};

// Send alerts for critical events
const sendAlert = async (entry: SecurityLogEntry): Promise<void> => {
  if (entry.level < LOG_CONFIG.alertThreshold) return;
  
  // Implement alerting logic here
  // Example: Send email, Slack message, PagerDuty alert, etc.
  console.error('SECURITY ALERT:', entry);
  
  // You could integrate with notification services here
  // await sendEmail(alertEmail, 'Security Alert', formatAlertMessage(entry));
  // await sendSlackMessage(alertChannel, formatAlertMessage(entry));
};

// Main logging function
export const logSecurityEvent = async (
  level: SecurityLogLevel,
  eventType: SecurityEventType,
  message: string,
  details?: Partial<SecurityLogEntry>
): Promise<void> => {
  const entry: SecurityLogEntry = {
    timestamp: new Date(),
    level,
    eventType,
    message,
    ...details,
    requestId: details?.requestId || crypto.randomUUID(),
  };
  
  // Console logging
  if (LOG_CONFIG.enableConsole) {
    const color = {
      [SecurityLogLevel.INFO]: '\x1b[36m',
      [SecurityLogLevel.WARNING]: '\x1b[33m',
      [SecurityLogLevel.ERROR]: '\x1b[31m',
      [SecurityLogLevel.CRITICAL]: '\x1b[35m',
      [SecurityLogLevel.ALERT]: '\x1b[41m\x1b[37m',
    }[level] || '\x1b[0m';
    
    console.log(`${color}[SECURITY]${'\x1b[0m'}`, formatLogEntry(entry));
  }
  
  // File logging
  writeToFile(entry);
  
  // Remote logging
  await sendToRemote(entry);
  
  // Send alerts for critical events
  await sendAlert(entry);
};

// Express middleware for automatic request logging
export const securityLoggingMiddleware = (req: Request & { user?: any }, res: any, next: any) => {
  // Generate request ID and fingerprint
  const requestId = crypto.randomUUID();
  const fingerprint = generateRequestFingerprint(req);
  
  // Attach to request for later use
  (req as any).securityContext = {
    requestId,
    fingerprint,
    startTime: Date.now(),
  };
  
  // Log high-risk paths
  const highRiskPaths = ['/api/auth/login', '/api/auth/register', '/api/admin', '/api/auth/reset-password'];
  if (highRiskPaths.some(path => req.path.startsWith(path))) {
    logSecurityEvent(
      SecurityLogLevel.INFO,
      SecurityEventType.LOGIN_SUCCESS,
      `High-risk endpoint accessed: ${req.path}`,
      {
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        path: req.path,
        method: req.method,
        requestId,
        fingerprint,
      }
    );
  }
  
  next();
};

// Helper functions for common logging scenarios

export const logLoginAttempt = (
  success: boolean,
  username: string,
  ip?: string,
  reason?: string
): void => {
  logSecurityEvent(
    success ? SecurityLogLevel.INFO : SecurityLogLevel.WARNING,
    success ? SecurityEventType.LOGIN_SUCCESS : SecurityEventType.LOGIN_FAILED,
    success ? `Successful login for user: ${username}` : `Failed login attempt for user: ${username}`,
    {
      username,
      ip,
      details: { reason }
    }
  );
};

export const logValidationFailure = (
  type: string,
  field: string,
  value: any,
  ip?: string,
  userId?: string
): void => {
  // Don't log sensitive values
  const sanitizedValue = typeof value === 'string' && value.length > 100 
    ? value.substring(0, 100) + '...' 
    : typeof value === 'object' 
    ? '[Object]' 
    : value;
  
  logSecurityEvent(
    SecurityLogLevel.WARNING,
    SecurityEventType.INPUT_VALIDATION_FAILED,
    `Validation failed for ${type} field: ${field}`,
    {
      ip,
      userId,
      details: {
        field,
        type,
        value: sanitizedValue
      }
    }
  );
};

export const logXSSAttempt = (
  input: string,
  source: string,
  ip?: string,
  userId?: string
): void => {
  logSecurityEvent(
    SecurityLogLevel.ERROR,
    SecurityEventType.XSS_ATTEMPT_DETECTED,
    `XSS attempt detected in ${source}`,
    {
      ip,
      userId,
      details: {
        source,
        inputSample: input.substring(0, 200)
      }
    }
  );
};

export const logSQLInjectionAttempt = (
  input: string,
  source: string,
  ip?: string,
  userId?: string
): void => {
  logSecurityEvent(
    SecurityLogLevel.CRITICAL,
    SecurityEventType.SQL_INJECTION_ATTEMPT,
    `SQL injection attempt detected in ${source}`,
    {
      ip,
      userId,
      details: {
        source,
        inputSample: input.substring(0, 200)
      }
    }
  );
};

export const logRateLimitExceeded = (
  endpoint: string,
  ip: string,
  userId?: string
): void => {
  logSecurityEvent(
    SecurityLogLevel.WARNING,
    SecurityEventType.RATE_LIMIT_EXCEEDED,
    `Rate limit exceeded for endpoint: ${endpoint}`,
    {
      ip,
      userId,
      path: endpoint
    }
  );
};

export const logFileUploadViolation = (
  reason: string,
  filename: string,
  ip?: string,
  userId?: string
): void => {
  logSecurityEvent(
    SecurityLogLevel.ERROR,
    SecurityEventType.FILE_UPLOAD_VIOLATION,
    `File upload violation: ${reason}`,
    {
      ip,
      userId,
      details: {
        filename,
        reason
      }
    }
  );
};

export const logUnauthorizedAccess = (
  resource: string,
  ip?: string,
  userId?: string
): void => {
  logSecurityEvent(
    SecurityLogLevel.WARNING,
    SecurityEventType.UNAUTHORIZED_ACCESS,
    `Unauthorized access attempt to: ${resource}`,
    {
      ip,
      userId,
      path: resource
    }
  );
};

// Audit trail for admin actions
export const logAdminAction = (
  action: string,
  target: string,
  adminId: string,
  details?: any
): void => {
  logSecurityEvent(
    SecurityLogLevel.INFO,
    SecurityEventType.ADMIN_ACTION,
    `Admin action: ${action} on ${target}`,
    {
      userId: adminId,
      details: {
        action,
        target,
        ...details
      }
    }
  );
};

// Security metrics collection
interface SecurityMetrics {
  failedLogins: Map<string, number>;
  xssAttempts: Map<string, number>;
  sqlInjectionAttempts: Map<string, number>;
  rateLimitHits: Map<string, number>;
  lastReset: Date;
}

const metrics: SecurityMetrics = {
  failedLogins: new Map(),
  xssAttempts: new Map(),
  sqlInjectionAttempts: new Map(),
  rateLimitHits: new Map(),
  lastReset: new Date(),
};

// Reset metrics periodically
setInterval(() => {
  metrics.failedLogins.clear();
  metrics.xssAttempts.clear();
  metrics.sqlInjectionAttempts.clear();
  metrics.rateLimitHits.clear();
  metrics.lastReset = new Date();
}, 60 * 60 * 1000); // Reset every hour

// Track security metrics
export const trackSecurityMetric = (
  type: 'failedLogin' | 'xssAttempt' | 'sqlInjection' | 'rateLimit',
  identifier: string
): void => {
  const map = {
    failedLogin: metrics.failedLogins,
    xssAttempt: metrics.xssAttempts,
    sqlInjection: metrics.sqlInjectionAttempts,
    rateLimit: metrics.rateLimitHits,
  }[type];
  
  const count = (map.get(identifier) || 0) + 1;
  map.set(identifier, count);
  
  // Alert if threshold exceeded
  if (count > 10) {
    logSecurityEvent(
      SecurityLogLevel.ALERT,
      SecurityEventType.BRUTE_FORCE_ATTEMPT,
      `Multiple ${type} attempts detected from: ${identifier}`,
      {
        details: { count, type }
      }
    );
  }
};

// Get security metrics summary
export const getSecurityMetrics = (): any => {
  return {
    failedLogins: Object.fromEntries(metrics.failedLogins),
    xssAttempts: Object.fromEntries(metrics.xssAttempts),
    sqlInjectionAttempts: Object.fromEntries(metrics.sqlInjectionAttempts),
    rateLimitHits: Object.fromEntries(metrics.rateLimitHits),
    lastReset: metrics.lastReset,
  };
};

// Export everything
export default {
  SecurityLogLevel,
  SecurityEventType,
  logSecurityEvent,
  securityLoggingMiddleware,
  logLoginAttempt,
  logValidationFailure,
  logXSSAttempt,
  logSQLInjectionAttempt,
  logRateLimitExceeded,
  logFileUploadViolation,
  logUnauthorizedAccess,
  logAdminAction,
  trackSecurityMetric,
  getSecurityMetrics,
  generateRequestFingerprint,
};