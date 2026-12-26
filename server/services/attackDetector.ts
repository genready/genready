import { ipBlockService } from './ipBlockService';
import { securityLogger, type SecurityEventType } from './securityLogger';
import { randomUUID } from 'crypto';

interface DetectionResult {
  detected: boolean;
  patterns: Array<{
    name: string;
    category: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    threatScore: number;
  }>;
  totalThreatScore: number;
  recommendedAction: 'allow' | 'monitor' | 'block';
}

// Local type for attack pattern data (in-memory only)
export interface AttackPatternData {
  id: string;
  name: string;
  category: string;
  pattern: string;
  description: string | null;
  severity: string;
  threatScore: number;
  isActive: boolean;
  detectionCount: number;
  lastDetectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type InsertAttackPattern = Omit<
  AttackPatternData,
  'id' | 'detectionCount' | 'lastDetectedAt' | 'createdAt' | 'updatedAt'
>;

// Common attack patterns (in-memory constants)
const DEFAULT_PATTERNS: InsertAttackPattern[] = [
  // SQL Injection patterns
  {
    name: 'SQL_UNION_SELECT',
    category: 'sql_injection',
    pattern: '\\b(UNION|union)\\s+(ALL\\s+)?SELECT\\b',
    description: 'SQL UNION SELECT injection attempt',
    severity: 'critical',
    threatScore: 100,
    isActive: true,
  },
  {
    name: 'SQL_DROP_TABLE',
    category: 'sql_injection',
    pattern: '\\b(DROP|drop)\\s+(TABLE|DATABASE|SCHEMA)\\b',
    description: 'SQL DROP statement injection',
    severity: 'critical',
    threatScore: 100,
    isActive: true,
  },
  {
    name: 'SQL_DROP_SIMPLE',
    category: 'sql_injection',
    pattern: '(DROP\\s+TABLE|drop\\s+table)',
    description: 'Simple DROP TABLE pattern',
    severity: 'critical',
    threatScore: 100,
    isActive: true,
  },
  {
    name: 'SQL_COMMENT_BYPASS',
    category: 'sql_injection',
    pattern: '(\'\\s*--\\s|"\\s*--\\s|\\)\\s*--\\s|/\\*[^*]*\\*/)',
    description: 'SQL comment injection for bypass (after quote or paren)',
    severity: 'high',
    threatScore: 80,
    isActive: true,
  },
  {
    name: 'SQL_TIME_BASED',
    category: 'sql_injection',
    pattern: '\\b(SLEEP|WAITFOR|BENCHMARK|pg_sleep)\\s*\\(',
    description: 'Time-based SQL injection',
    severity: 'high',
    threatScore: 90,
    isActive: true,
  },

  // XSS patterns - Made more specific to reduce false positives
  {
    name: 'XSS_SCRIPT_TAG',
    category: 'xss',
    // Bounded quantifiers cap the cost of each start, so the scan stays
    // linear (security audit run-3: .*? rescanned the input from every start).
    pattern: '<\\s*script[^<>]{0,512}>[\\s\\S]{0,2048}?</\\s*script\\s*>',
    description: 'Script tag XSS attempt',
    severity: 'critical',
    threatScore: 95,
    isActive: true,
  },
  {
    name: 'XSS_EVENT_HANDLER',
    category: 'xss',
    pattern: '\\bon(click|load|error|mouseover|submit|keyup|change)\\s*=\\s*["\'][^"\']*\\(',
    description: 'Event handler XSS attempt',
    severity: 'high',
    threatScore: 85,
    isActive: true,
  },
  {
    name: 'XSS_JAVASCRIPT_PROTOCOL',
    category: 'xss',
    pattern: 'javascript\\s*:\\s*[^\\s]+',
    description: 'JavaScript protocol XSS',
    severity: 'high',
    threatScore: 85,
    isActive: true,
  },
  {
    name: 'XSS_DATA_URI',
    category: 'xss',
    pattern: 'data:\\s*text/html',
    description: 'Data URI XSS attempt',
    severity: 'high',
    threatScore: 80,
    isActive: true,
  },

  // Path Traversal patterns
  {
    name: 'PATH_TRAVERSAL_BASIC',
    category: 'path_traversal',
    pattern: '\\.\\.[\\\\/]',
    description: 'Basic path traversal attempt',
    severity: 'high',
    threatScore: 75,
    isActive: true,
  },
  {
    name: 'PATH_TRAVERSAL_ENCODED',
    category: 'path_traversal',
    pattern: '(%2e%2e|%252e%252e)',
    description: 'Encoded path traversal',
    severity: 'high',
    threatScore: 80,
    isActive: true,
  },
  {
    name: 'PATH_ETC_PASSWD',
    category: 'path_traversal',
    pattern: '(etc/passwd|etc/shadow|.htaccess|web\\.config)',
    description: 'Sensitive file access attempt',
    severity: 'critical',
    threatScore: 100,
    isActive: true,
  },

  // Command Injection patterns
  {
    name: 'CMD_INJECTION_BASIC',
    category: 'command_injection',
    pattern: '[;|&`]\\s*(ls|cat|wget|curl|rm|chmod)',
    description: 'Command injection attempt',
    severity: 'critical',
    threatScore: 100,
    isActive: true,
  },
  {
    name: 'CMD_INJECTION_BACKTICK',
    category: 'command_injection',
    pattern: '`[^`]+`',
    description: 'Backtick command execution',
    severity: 'high',
    threatScore: 90,
    isActive: true,
  },

  // XXE patterns
  {
    name: 'XXE_DOCTYPE',
    category: 'xxe',
    pattern: '<!DOCTYPE[^>]{1,1024}?\\bSYSTEM\\b',
    description: 'XXE DOCTYPE with SYSTEM',
    severity: 'high',
    threatScore: 85,
    isActive: true,
  },
  {
    name: 'XXE_ENTITY',
    category: 'xxe',
    pattern: '<!ENTITY[^<>]+>',
    description: 'XXE ENTITY declaration',
    severity: 'high',
    threatScore: 85,
    isActive: true,
  },

  // LDAP Injection patterns
  {
    name: 'LDAP_INJECTION',
    category: 'ldap_injection',
    // Bounded, so each start costs at most a few hundred steps (audit run-3:
    // .*?=.*? was cubic).
    pattern: '\\([|&]\\([^=()]{0,256}=.{0,256}?\\)\\)',
    description: 'LDAP injection filter bypass',
    severity: 'high',
    threatScore: 80,
    isActive: true,
  },

  // NoSQL Injection patterns
  {
    name: 'NOSQL_INJECTION',
    category: 'nosql_injection',
    pattern: '\\$\\b(gt|lt|gte|lte|ne|eq|regex|where|exists)\\b',
    description: 'NoSQL operator injection',
    severity: 'high',
    threatScore: 85,
    isActive: true,
  },

  // CSRF patterns
  {
    name: 'CSRF_REFERRER_MISMATCH',
    category: 'csrf',
    pattern: '^$',
    description: 'Missing or mismatched referrer',
    severity: 'medium',
    threatScore: 50,
    isActive: true,
  },

  // File Upload patterns
  {
    name: 'FILE_UPLOAD_PHP',
    category: 'file_upload',
    pattern: '\\.(php[0-9]?|phtml|phar)$',
    description: 'PHP file upload attempt',
    severity: 'critical',
    threatScore: 95,
    isActive: true,
  },
  {
    name: 'FILE_UPLOAD_EXECUTABLE',
    category: 'file_upload',
    pattern: '\\.(exe|dll|bat|cmd|com|ps1|vbs|jar)$',
    description: 'Executable file upload',
    severity: 'high',
    threatScore: 90,
    isActive: true,
  },
];

export class AttackDetector {
  private patterns: Map<string, AttackPatternData> = new Map();

  constructor() {
    // Load in-memory patterns on initialization
    this.loadDefaultPatterns();
  }

  // Load default patterns into memory
  private loadDefaultPatterns(): void {
    const now = new Date();
    DEFAULT_PATTERNS.forEach((p) => {
      const id = randomUUID();
      this.patterns.set(id, {
        ...p,
        id,
        detectionCount: 0,
        lastDetectedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  // Detect attacks in request
  async detectAttack(requestData: {
    path?: string;
    query?: any;
    body?: any;
    headers?: any;
    cookies?: string;
    userAgent?: string;
  }): Promise<DetectionResult> {
    const detectedPatterns: Array<{
      name: string;
      category: string;
      severity: 'low' | 'medium' | 'high' | 'critical';
      threatScore: number;
      id: string;
    }> = [];

    // Convert all data to strings for pattern matching
    const dataToCheck: string[] = [];

    if (requestData.path) dataToCheck.push(requestData.path);
    if (requestData.query) dataToCheck.push(JSON.stringify(requestData.query));
    if (requestData.body) dataToCheck.push(JSON.stringify(requestData.body));
    if (requestData.headers) dataToCheck.push(JSON.stringify(requestData.headers));
    if (requestData.cookies) dataToCheck.push(requestData.cookies);
    if (requestData.userAgent) dataToCheck.push(requestData.userAgent);

    const combinedData = dataToCheck.join(' ');

    // Check each pattern
    for (const [id, pattern] of Array.from(this.patterns.entries())) {
      if (!pattern.isActive) continue;
      try {
        const regex = new RegExp(pattern.pattern, 'gi');
        if (regex.test(combinedData)) {
          detectedPatterns.push({
            id,
            name: pattern.name,
            category: pattern.category,
            severity: pattern.severity as 'low' | 'medium' | 'high' | 'critical',
            threatScore: pattern.threatScore,
          });

          // Update in-memory detection count
          pattern.detectionCount++;
          pattern.lastDetectedAt = new Date();
        }
      } catch (error) {
        console.error(`Error checking pattern ${pattern.name}:`, error);
      }
    }

    // Special checks
    if (requestData.headers) {
      // Check for CSRF (missing referer on state-changing requests)
      if (
        requestData.headers.method &&
        ['POST', 'PUT', 'DELETE', 'PATCH'].includes(requestData.headers.method)
      ) {
        if (!requestData.headers.referer || !requestData.headers.origin) {
          // Find CSRF pattern by name
          const csrfEntry = Array.from(this.patterns.values()).find(
            (p) => p.name === 'CSRF_REFERRER_MISMATCH',
          );
          if (csrfEntry) {
            detectedPatterns.push({
              id: csrfEntry.id,
              name: csrfEntry.name,
              category: csrfEntry.category,
              severity: csrfEntry.severity as 'low' | 'medium' | 'high' | 'critical',
              threatScore: csrfEntry.threatScore,
            });
          }
        }
      }
    }

    // Calculate total threat score
    const totalThreatScore = detectedPatterns.reduce((sum, p) => sum + p.threatScore, 0);

    // Determine recommended action with much higher thresholds to avoid false positives
    let recommendedAction: 'allow' | 'monitor' | 'block' = 'allow';

    // Check for critical severity patterns first
    const criticalPatterns = detectedPatterns.filter((p) => p.severity === 'critical');
    const highPatterns = detectedPatterns.filter((p) => p.severity === 'high');

    // Use environment variables for thresholds, with defaults
    const blockThreshold = parseInt(process.env.THREAT_SCORE_BLOCK || '300');
    const monitorThreshold = parseInt(process.env.THREAT_SCORE_MONITOR || '150');

    if (
      criticalPatterns.length >= 2 ||
      (criticalPatterns.length === 1 && highPatterns.length >= 1) ||
      totalThreatScore >= blockThreshold ||
      highPatterns.length >= 4
    ) {
      recommendedAction = 'block';
    } else if (
      totalThreatScore >= monitorThreshold ||
      highPatterns.length >= 2 ||
      criticalPatterns.length === 1
    ) {
      recommendedAction = 'monitor';
    }

    return {
      detected: detectedPatterns.length > 0,
      patterns: detectedPatterns.map(({ id: _id, ...rest }) => rest),
      totalThreatScore,
      recommendedAction,
    };
  }

  // Process detected attack
  async processDetectedAttack(
    detection: DetectionResult,
    context: {
      ipAddress: string;
      userId?: string;
      userAgent?: string;
      requestMethod?: string;
      requestPath?: string;
      /** The attack is only logged, and does not count for a block of the address. */
      neverBlock?: boolean;
    },
  ): Promise<void> {
    // Log to security logger
    for (const pattern of detection.patterns) {
      await securityLogger.log({
        eventType: this.mapCategoryToEventType(pattern.category),
        severity: this.mapSeverityToLoggerSeverity(pattern.severity),
        ipAddress: context.ipAddress,
        userId: context.userId,
        userAgent: context.userAgent,
        requestMethod: context.requestMethod,
        requestPath: context.requestPath,
        attackPattern: pattern.name,
        threatScore: pattern.threatScore,
        metadata: {
          detectedPatterns: detection.patterns.map((p) => p.name),
          totalThreatScore: detection.totalThreatScore,
          recommendedAction: detection.recommendedAction,
        },
      });
    }

    // Record violation in IP blocking service (unless disabled via env var)
    if (
      detection.recommendedAction !== 'allow' &&
      !context.neverBlock &&
      process.env.DISABLE_IP_BLOCKING !== 'true'
    ) {
      const highestSeverity = this.getHighestSeverity(detection.patterns);
      await ipBlockService.recordViolation(
        context.ipAddress,
        `Attack detected: ${detection.patterns.map((p) => p.category).join(', ')}`,
        highestSeverity,
        {
          patterns: detection.patterns,
          threatScore: detection.totalThreatScore,
        },
      );
    }
  }

  // Map category to security event type
  private mapCategoryToEventType(category: string): SecurityEventType {
    const mapping: Record<string, SecurityEventType> = {
      sql_injection: 'sql_injection',
      xss: 'xss_attempt',
      csrf: 'csrf_attempt',
      path_traversal: 'path_traversal',
      command_injection: 'command_injection',
      xxe: 'xxe_attempt',
      ldap_injection: 'ldap_injection',
      nosql_injection: 'sql_injection',
      file_upload: 'file_upload',
    };

    return mapping[category] || 'suspicious_activity';
  }

  // Map attack severity to logger severity
  private mapSeverityToLoggerSeverity(
    severity: 'low' | 'medium' | 'high' | 'critical',
  ): 'info' | 'warning' | 'error' | 'critical' {
    const mapping: Record<string, 'info' | 'warning' | 'error' | 'critical'> = {
      low: 'info',
      medium: 'warning',
      high: 'error',
      critical: 'critical',
    };
    return mapping[severity] || 'warning';
  }

  // Get highest severity from patterns
  private getHighestSeverity(
    patterns: Array<{ severity: 'low' | 'medium' | 'high' | 'critical' }>,
  ): 'low' | 'medium' | 'high' | 'critical' {
    const severityOrder = ['low', 'medium', 'high', 'critical'];
    let highest = 'low';

    for (const pattern of patterns) {
      if (severityOrder.indexOf(pattern.severity) > severityOrder.indexOf(highest)) {
        highest = pattern.severity;
      }
    }

    return highest as 'low' | 'medium' | 'high' | 'critical';
  }

  // Add custom pattern (in-memory only)
  async addPattern(pattern: InsertAttackPattern): Promise<AttackPatternData> {
    const now = new Date();
    const id = randomUUID();
    const newPattern: AttackPatternData = {
      ...pattern,
      id,
      detectionCount: 0,
      lastDetectedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.patterns.set(id, newPattern);
    return newPattern;
  }

  // Update pattern (in-memory only)
  async updatePattern(id: string, updates: Partial<InsertAttackPattern>): Promise<void> {
    const existing = this.patterns.get(id);
    if (existing) {
      Object.assign(existing, updates, { updatedAt: new Date() });
    }
  }

  // Get pattern statistics (in-memory)
  async getStatistics(): Promise<{
    totalPatterns: number;
    activePatterns: number;
    detectionsByCategory: Record<string, number>;
    topDetectedPatterns: Array<{ name: string; count: number }>;
  }> {
    const allPatterns = Array.from(this.patterns.values());

    const stats = {
      totalPatterns: allPatterns.length,
      activePatterns: allPatterns.filter((p) => p.isActive).length,
      detectionsByCategory: {} as Record<string, number>,
      topDetectedPatterns: [] as Array<{ name: string; count: number }>,
    };

    allPatterns.forEach((pattern) => {
      const count = pattern.detectionCount;
      stats.detectionsByCategory[pattern.category] =
        (stats.detectionsByCategory[pattern.category] || 0) + count;
    });

    stats.topDetectedPatterns = allPatterns
      .map((p) => ({ name: p.name, count: p.detectionCount }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return stats;
  }
}

// Export singleton instance
export const attackDetector = new AttackDetector();
