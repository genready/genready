import { attackPatterns, type AttackPattern, type InsertAttackPattern } from "@shared/schema";
import { db } from "../db";
import { eq, and, inArray } from "drizzle-orm";
import { ipBlockService } from "./ipBlockService";
import { securityLogger, type SecurityEventType } from "./securityLogger";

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

// Common attack patterns
const DEFAULT_PATTERNS: InsertAttackPattern[] = [
  // SQL Injection patterns
  {
    name: 'SQL_UNION_SELECT',
    category: 'sql_injection',
    pattern: '\\b(UNION|union)\\s+(ALL\\s+)?SELECT\\b',
    description: 'SQL UNION SELECT injection attempt',
    severity: 'critical',
    threatScore: '100',
    isActive: 'true'
  },
  {
    name: 'SQL_DROP_TABLE',
    category: 'sql_injection', 
    pattern: '\\b(DROP|drop)\\s+(TABLE|DATABASE|SCHEMA)\\b',
    description: 'SQL DROP statement injection',
    severity: 'critical',
    threatScore: '100',
    isActive: 'true'
  },
  {
    name: 'SQL_DROP_SIMPLE',
    category: 'sql_injection',
    pattern: '(DROP\\s+TABLE|drop\\s+table)',
    description: 'Simple DROP TABLE pattern',
    severity: 'critical',
    threatScore: '100',
    isActive: 'true'
  },
  {
    name: 'SQL_COMMENT_BYPASS',
    category: 'sql_injection',
    pattern: '(--\\s|--$|#\\s|#$|/\\*.*?\\*/)',
    description: 'SQL comment injection for bypass',
    severity: 'high',
    threatScore: '80',
    isActive: 'true'
  },
  {
    name: 'SQL_TIME_BASED',
    category: 'sql_injection',
    pattern: '\\b(SLEEP|WAITFOR|BENCHMARK|pg_sleep)\\s*\\(',
    description: 'Time-based SQL injection',
    severity: 'high',
    threatScore: '90',
    isActive: 'true'
  },
  
  // XSS patterns - Made more specific to reduce false positives
  {
    name: 'XSS_SCRIPT_TAG',
    category: 'xss',
    pattern: '<\\s*script[^>]*>.*?</\\s*script\\s*>',
    description: 'Script tag XSS attempt',
    severity: 'critical',
    threatScore: '95',
    isActive: 'true'
  },
  {
    name: 'XSS_EVENT_HANDLER',
    category: 'xss',
    // More specific pattern - requires on* event handler with actual JS code
    pattern: '\\bon(click|load|error|mouseover|submit|keyup|change)\\s*=\\s*["\'][^"\']*\\(',
    description: 'Event handler XSS attempt',
    severity: 'high',
    threatScore: '85',
    isActive: 'true'
  },
  {
    name: 'XSS_JAVASCRIPT_PROTOCOL',
    category: 'xss',
    // More specific - requires javascript: followed by code
    pattern: 'javascript\\s*:\\s*[^\\s]+',
    description: 'JavaScript protocol XSS',
    severity: 'high',
    threatScore: '85',
    isActive: 'true'
  },
  {
    name: 'XSS_DATA_URI',
    category: 'xss',
    pattern: 'data:\\s*text/html',
    description: 'Data URI XSS attempt',
    severity: 'high',
    threatScore: '80',
    isActive: 'true'
  },
  
  // Path Traversal patterns
  {
    name: 'PATH_TRAVERSAL_BASIC',
    category: 'path_traversal',
    pattern: '\\.\\.[\\\\/]',
    description: 'Basic path traversal attempt',
    severity: 'high',
    threatScore: '75',
    isActive: 'true'
  },
  {
    name: 'PATH_TRAVERSAL_ENCODED',
    category: 'path_traversal',
    pattern: '(%2e%2e|%252e%252e)',
    description: 'Encoded path traversal',
    severity: 'high',
    threatScore: '80',
    isActive: 'true'
  },
  {
    name: 'PATH_ETC_PASSWD',
    category: 'path_traversal',
    pattern: '(etc/passwd|etc/shadow|.htaccess|web\\.config)',
    description: 'Sensitive file access attempt',
    severity: 'critical',
    threatScore: '100',
    isActive: 'true'
  },
  
  // Command Injection patterns
  {
    name: 'CMD_INJECTION_BASIC',
    category: 'command_injection',
    pattern: '[;|&`]\\s*(ls|cat|wget|curl|rm|chmod)',
    description: 'Command injection attempt',
    severity: 'critical',
    threatScore: '100',
    isActive: 'true'
  },
  {
    name: 'CMD_INJECTION_BACKTICK',
    category: 'command_injection',
    pattern: '`[^`]+`',
    description: 'Backtick command execution',
    severity: 'high',
    threatScore: '90',
    isActive: 'true'
  },
  
  // XXE patterns
  {
    name: 'XXE_DOCTYPE',
    category: 'xxe',
    pattern: '<!DOCTYPE[^>]+\\bSYSTEM\\b',
    description: 'XXE DOCTYPE with SYSTEM',
    severity: 'high',
    threatScore: '85',
    isActive: 'true'
  },
  {
    name: 'XXE_ENTITY',
    category: 'xxe',
    pattern: '<!ENTITY[^>]+>',
    description: 'XXE ENTITY declaration',
    severity: 'high',
    threatScore: '85',
    isActive: 'true'
  },
  
  // LDAP Injection patterns
  {
    name: 'LDAP_INJECTION',
    category: 'ldap_injection',
    pattern: '\\(\\|\\(.*?=.*?\\)\\)|\\(\\&\\(.*?=.*?\\)\\)',
    description: 'LDAP injection filter bypass',
    severity: 'high',
    threatScore: '80',
    isActive: 'true'
  },
  
  // NoSQL Injection patterns
  {
    name: 'NOSQL_INJECTION',
    category: 'nosql_injection',
    pattern: '\\$\\b(gt|lt|gte|lte|ne|eq|regex|where|exists)\\b',
    description: 'NoSQL operator injection',
    severity: 'high',
    threatScore: '85',
    isActive: 'true'
  },
  
  // CSRF patterns
  {
    name: 'CSRF_REFERRER_MISMATCH',
    category: 'csrf',
    pattern: '^$', // This will be checked programmatically
    description: 'Missing or mismatched referrer',
    severity: 'medium',
    threatScore: '50',
    isActive: 'true'
  },
  
  // File Upload patterns
  {
    name: 'FILE_UPLOAD_PHP',
    category: 'file_upload',
    pattern: '\\.(php[0-9]?|phtml|phar)$',
    description: 'PHP file upload attempt',
    severity: 'critical',
    threatScore: '95',
    isActive: 'true'
  },
  {
    name: 'FILE_UPLOAD_EXECUTABLE',
    category: 'file_upload',
    pattern: '\\.(exe|dll|bat|cmd|com|ps1|vbs|jar)$',
    description: 'Executable file upload',
    severity: 'high',
    threatScore: '90',
    isActive: 'true'
  }
];

export class AttackDetector {
  private patterns: Map<string, AttackPattern> = new Map();
  private patternsLoaded: boolean = false;

  constructor() {
    // Load patterns on initialization
    this.loadPatterns().catch(console.error);
  }

  // Initialize default patterns in database
  async initializeDefaultPatterns(): Promise<void> {
    try {
      for (const pattern of DEFAULT_PATTERNS) {
        // Check if pattern exists
        const [existing] = await db
          .select()
          .from(attackPatterns)
          .where(eq(attackPatterns.name, pattern.name))
          .limit(1);
        
        if (!existing) {
          await db.insert(attackPatterns).values(pattern);
        }
      }
      
      // Reload patterns
      await this.loadPatterns();
    } catch (error) {
      console.error('Error initializing default patterns:', error);
    }
  }

  // Load patterns from database
  async loadPatterns(): Promise<void> {
    try {
      const patterns = await db
        .select()
        .from(attackPatterns)
        .where(eq(attackPatterns.isActive, 'true'));
      
      this.patterns.clear();
      patterns.forEach(pattern => {
        this.patterns.set(pattern.name, pattern);
      });
      
      this.patternsLoaded = true;
    } catch (error) {
      console.error('Error loading attack patterns:', error);
    }
  }

  // Detect attacks in request
  async detectAttack(
    requestData: {
      path?: string;
      query?: any;
      body?: any;
      headers?: any;
      cookies?: string;
      userAgent?: string;
    }
  ): Promise<DetectionResult> {
    // Ensure patterns are loaded
    if (!this.patternsLoaded) {
      await this.loadPatterns();
    }

    const detectedPatterns: Array<{
      name: string;
      category: string;
      severity: 'low' | 'medium' | 'high' | 'critical';
      threatScore: number;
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
    for (const [name, pattern] of Array.from(this.patterns.entries())) {
      try {
        const regex = new RegExp(pattern.pattern, 'gi');
        if (regex.test(combinedData)) {
          detectedPatterns.push({
            name: pattern.name,
            category: pattern.category,
            severity: pattern.severity as 'low' | 'medium' | 'high' | 'critical',
            threatScore: parseInt(pattern.threatScore || '50')
          });
          
          // Update detection count
          await this.updateDetectionCount(pattern.id);
        }
      } catch (error) {
        console.error(`Error checking pattern ${name}:`, error);
      }
    }
    
    // Special checks
    if (requestData.headers) {
      // Check for CSRF (missing referer on state-changing requests)
      if (requestData.headers.method && ['POST', 'PUT', 'DELETE', 'PATCH'].includes(requestData.headers.method)) {
        if (!requestData.headers.referer || !requestData.headers.origin) {
          const csrfPattern = this.patterns.get('CSRF_REFERRER_MISMATCH');
          if (csrfPattern) {
            detectedPatterns.push({
              name: csrfPattern.name,
              category: csrfPattern.category,
              severity: csrfPattern.severity as 'low' | 'medium' | 'high' | 'critical',
              threatScore: parseInt(csrfPattern.threatScore || '50')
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
    const criticalPatterns = detectedPatterns.filter(p => p.severity === 'critical');
    const highPatterns = detectedPatterns.filter(p => p.severity === 'high');
    
    // Use environment variables for thresholds, with defaults
    const blockThreshold = parseInt(process.env.THREAT_SCORE_BLOCK || '300'); // Lowered from 500
    const monitorThreshold = parseInt(process.env.THREAT_SCORE_MONITOR || '150'); // Lowered from 300
    
    // Balanced approach: Block severe attacks while avoiding false positives
    // Block conditions (any of these):
    // 1. Two or more critical patterns (definite attack)
    // 2. One critical + one high pattern (likely attack)
    // 3. Total threat score exceeds block threshold
    // 4. Four or more high severity patterns
    if (criticalPatterns.length >= 2 || 
        (criticalPatterns.length === 1 && highPatterns.length >= 1) ||
        totalThreatScore >= blockThreshold ||
        highPatterns.length >= 4) {
      recommendedAction = 'block';
    }
    // Monitor suspicious but not conclusive patterns
    else if (totalThreatScore >= monitorThreshold || 
             highPatterns.length >= 2 ||
             criticalPatterns.length === 1) {
      recommendedAction = 'monitor';
    }
    
    return {
      detected: detectedPatterns.length > 0,
      patterns: detectedPatterns,
      totalThreatScore,
      recommendedAction
    };
  }

  // Update pattern detection count
  private async updateDetectionCount(patternId: string): Promise<void> {
    try {
      const [pattern] = await db
        .select()
        .from(attackPatterns)
        .where(eq(attackPatterns.id, patternId))
        .limit(1);
      
      if (pattern) {
        const currentCount = parseInt(pattern.detectionCount || '0');
        await db
          .update(attackPatterns)
          .set({
            detectionCount: (currentCount + 1).toString(),
            lastDetectedAt: new Date(),
            updatedAt: new Date()
          })
          .where(eq(attackPatterns.id, patternId));
      }
    } catch (error) {
      console.error('Error updating detection count:', error);
    }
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
    }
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
          detectedPatterns: detection.patterns.map(p => p.name),
          totalThreatScore: detection.totalThreatScore,
          recommendedAction: detection.recommendedAction
        }
      });
    }
    
    // Record violation in IP blocking service (unless disabled via env var)
    if (detection.recommendedAction !== 'allow' && process.env.DISABLE_IP_BLOCKING !== 'true') {
      const highestSeverity = this.getHighestSeverity(detection.patterns);
      await ipBlockService.recordViolation(
        context.ipAddress,
        `Attack detected: ${detection.patterns.map(p => p.category).join(', ')}`,
        highestSeverity,
        {
          patterns: detection.patterns,
          threatScore: detection.totalThreatScore
        }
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
      nosql_injection: 'sql_injection', // Using sql_injection for NoSQL too
      file_upload: 'file_upload'
    };
    
    return mapping[category] || 'suspicious_activity';
  }

  // Map attack severity to logger severity
  private mapSeverityToLoggerSeverity(severity: 'low' | 'medium' | 'high' | 'critical'): 'info' | 'warning' | 'error' | 'critical' {
    const mapping: Record<string, 'info' | 'warning' | 'error' | 'critical'> = {
      low: 'info',
      medium: 'warning',
      high: 'error',
      critical: 'critical'
    };
    return mapping[severity] || 'warning';
  }

  // Get highest severity from patterns
  private getHighestSeverity(
    patterns: Array<{ severity: 'low' | 'medium' | 'high' | 'critical' }>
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

  // Add custom pattern
  async addPattern(pattern: InsertAttackPattern): Promise<AttackPattern> {
    try {
      const [newPattern] = await db
        .insert(attackPatterns)
        .values(pattern)
        .returning();
      
      // Reload patterns
      await this.loadPatterns();
      
      return newPattern;
    } catch (error) {
      console.error('Error adding pattern:', error);
      throw error;
    }
  }

  // Update pattern
  async updatePattern(id: string, updates: Partial<InsertAttackPattern>): Promise<void> {
    try {
      await db
        .update(attackPatterns)
        .set({
          ...updates,
          updatedAt: new Date()
        })
        .where(eq(attackPatterns.id, id));
      
      // Reload patterns
      await this.loadPatterns();
    } catch (error) {
      console.error('Error updating pattern:', error);
      throw error;
    }
  }

  // Get pattern statistics
  async getStatistics(): Promise<{
    totalPatterns: number;
    activePatterns: number;
    detectionsByCategory: Record<string, number>;
    topDetectedPatterns: Array<{ name: string; count: number }>;
  }> {
    try {
      const allPatterns = await db.select().from(attackPatterns);
      
      const stats = {
        totalPatterns: allPatterns.length,
        activePatterns: allPatterns.filter(p => p.isActive === 'true').length,
        detectionsByCategory: {} as Record<string, number>,
        topDetectedPatterns: [] as Array<{ name: string; count: number }>
      };
      
      // Count by category and get top detected
      allPatterns.forEach(pattern => {
        const count = parseInt(pattern.detectionCount || '0');
        
        // Count by category
        stats.detectionsByCategory[pattern.category] = 
          (stats.detectionsByCategory[pattern.category] || 0) + count;
      });
      
      // Get top detected patterns
      stats.topDetectedPatterns = allPatterns
        .map(p => ({ name: p.name, count: parseInt(p.detectionCount || '0') }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10);
      
      return stats;
    } catch (error) {
      console.error('Error getting pattern statistics:', error);
      return {
        totalPatterns: 0,
        activePatterns: 0,
        detectionsByCategory: {},
        topDetectedPatterns: []
      };
    }
  }
}

// Export singleton instance
export const attackDetector = new AttackDetector();