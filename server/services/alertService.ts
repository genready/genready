import { securityAlerts, type SecurityAlert, type InsertSecurityAlert } from "@shared/schema";
import { db } from "../db";
import { eq, and, gte } from "drizzle-orm";
import { securityLogger } from "./securityLogger";

interface AlertCondition {
  type: 'threshold' | 'pattern' | 'frequency' | 'combination';
  metric?: string;
  threshold?: number;
  pattern?: string;
  timeWindow?: number; // in minutes
  frequency?: number;
  conditions?: AlertCondition[]; // for combination type
  operator?: 'and' | 'or'; // for combination type
}

interface NotificationChannel {
  type: 'console' | 'email' | 'webhook' | 'database';
  config?: {
    email?: string;
    webhookUrl?: string;
    headers?: Record<string, string>;
  };
}

interface AlertTrigger {
  alertId: string;
  alertName: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  message: string;
  details: any;
  timestamp: Date;
}

export class AlertService {
  private alerts: Map<string, SecurityAlert> = new Map();
  private lastCheckTime: Date = new Date();
  private checkInterval: NodeJS.Timeout | null = null;
  private readonly checkIntervalMs = 60000; // 1 minute

  constructor() {
    // Load alerts and start monitoring
    this.initialize().catch(console.error);
  }

  async initialize(): Promise<void> {
    await this.loadAlerts();
    this.startMonitoring();
    await this.initializeDefaultAlerts();
  }

  // Initialize default security alerts
  async initializeDefaultAlerts(): Promise<void> {
    const defaultAlerts: InsertSecurityAlert[] = [
      {
        name: 'Critical Attack Detected',
        alertType: 'pattern',
        condition: {
          type: 'pattern',
          pattern: 'critical',
          metric: 'severity'
        },
        severity: 'critical',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '5'
      },
      {
        name: 'High Rate of Failed Logins',
        alertType: 'frequency',
        condition: {
          type: 'frequency',
          metric: 'login_failure',
          frequency: 10,
          timeWindow: 5
        },
        severity: 'high',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '30'
      },
      {
        name: 'Brute Force Attack',
        alertType: 'frequency',
        condition: {
          type: 'frequency',
          metric: 'login_failure',
          frequency: 20,
          timeWindow: 10
        },
        severity: 'critical',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '60'
      },
      {
        name: 'Multiple Attack Types from Same IP',
        alertType: 'combination',
        condition: {
          type: 'combination',
          operator: 'and',
          conditions: [
            {
              type: 'frequency',
              metric: 'unique_attack_types',
              frequency: 3,
              timeWindow: 10
            },
            {
              type: 'threshold',
              metric: 'total_threat_score',
              threshold: 200
            }
          ]
        },
        severity: 'critical',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '30'
      },
      {
        name: 'SQL Injection Campaign',
        alertType: 'frequency',
        condition: {
          type: 'frequency',
          metric: 'sql_injection',
          frequency: 5,
          timeWindow: 5
        },
        severity: 'critical',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '60'
      },
      {
        name: 'XSS Attack Wave',
        alertType: 'frequency',
        condition: {
          type: 'frequency',
          metric: 'xss_attempt',
          frequency: 5,
          timeWindow: 5
        },
        severity: 'critical',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '60'
      },
      {
        name: 'Unusual Traffic Spike',
        alertType: 'threshold',
        condition: {
          type: 'threshold',
          metric: 'request_rate',
          threshold: 1000,
          timeWindow: 1
        },
        severity: 'medium',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' }
        ],
        cooldownMinutes: '15'
      },
      {
        name: 'High Error Rate',
        alertType: 'threshold',
        condition: {
          type: 'threshold',
          metric: 'error_rate',
          threshold: 50,
          timeWindow: 5
        },
        severity: 'high',
        isActive: 'true',
        notificationChannels: [
          { type: 'console' },
          { type: 'database' }
        ],
        cooldownMinutes: '30'
      }
    ];

    for (const alert of defaultAlerts) {
      try {
        // Check if alert already exists
        const [existing] = await db
          .select()
          .from(securityAlerts)
          .where(eq(securityAlerts.name, alert.name))
          .limit(1);

        if (!existing) {
          await db.insert(securityAlerts).values(alert);
        }
      } catch (error) {
        console.error(`Error creating default alert ${alert.name}:`, error);
      }
    }

    // Reload alerts
    await this.loadAlerts();
  }

  // Load alerts from database
  async loadAlerts(): Promise<void> {
    try {
      const alerts = await db
        .select()
        .from(securityAlerts)
        .where(eq(securityAlerts.isActive, 'true'));

      this.alerts.clear();
      alerts.forEach(alert => {
        this.alerts.set(alert.id, alert);
      });
    } catch (error) {
      console.error('Error loading alerts:', error);
    }
  }

  // Start monitoring for alerts
  startMonitoring(): void {
    if (!this.checkInterval) {
      this.checkInterval = setInterval(() => {
        this.checkAlerts().catch(console.error);
      }, this.checkIntervalMs);
    }
  }

  // Stop monitoring
  stopMonitoring(): void {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  // Check all active alerts
  async checkAlerts(): Promise<void> {
    const now = new Date();
    const triggeredAlerts: AlertTrigger[] = [];

    for (const [id, alert] of Array.from(this.alerts.entries())) {
      try {
        // Check cooldown
        if (alert.lastTriggeredAt) {
          const cooldownMs = parseInt(alert.cooldownMinutes || '60') * 60 * 1000;
          const lastTriggered = new Date(alert.lastTriggeredAt);
          if (now.getTime() - lastTriggered.getTime() < cooldownMs) {
            continue; // Skip this alert, still in cooldown
          }
        }

        // Check alert condition
        const condition = alert.condition as AlertCondition;
        const triggered = await this.evaluateCondition(condition, this.lastCheckTime, now);

        if (triggered) {
          triggeredAlerts.push({
            alertId: alert.id,
            alertName: alert.name,
            severity: alert.severity as 'low' | 'medium' | 'high' | 'critical',
            message: `Security alert triggered: ${alert.name}`,
            details: condition,
            timestamp: now
          });

          // Update alert trigger info
          await this.updateAlertTrigger(alert.id);
        }
      } catch (error) {
        console.error(`Error checking alert ${alert.name}:`, error);
      }
    }

    // Process triggered alerts
    for (const trigger of triggeredAlerts) {
      await this.processAlert(trigger);
    }

    this.lastCheckTime = now;
  }

  // Evaluate alert condition
  private async evaluateCondition(
    condition: AlertCondition,
    startTime: Date,
    endTime: Date
  ): Promise<boolean> {
    switch (condition.type) {
      case 'threshold':
        return await this.evaluateThresholdCondition(condition, startTime, endTime);
      
      case 'frequency':
        return await this.evaluateFrequencyCondition(condition, startTime, endTime);
      
      case 'pattern':
        return await this.evaluatePatternCondition(condition, startTime, endTime);
      
      case 'combination':
        return await this.evaluateCombinationCondition(condition, startTime, endTime);
      
      default:
        return false;
    }
  }

  // Evaluate threshold condition
  private async evaluateThresholdCondition(
    condition: AlertCondition,
    startTime: Date,
    endTime: Date
  ): Promise<boolean> {
    if (!condition.metric || condition.threshold === undefined) return false;

    const timeWindow = condition.timeWindow || 5; // Default 5 minutes
    const windowStart = new Date(endTime.getTime() - timeWindow * 60 * 1000);

    // Get metric value based on metric type
    const metricValue = await this.getMetricValue(condition.metric, windowStart, endTime);

    return metricValue >= condition.threshold;
  }

  // Evaluate frequency condition
  private async evaluateFrequencyCondition(
    condition: AlertCondition,
    startTime: Date,
    endTime: Date
  ): Promise<boolean> {
    if (!condition.metric || condition.frequency === undefined) return false;

    const timeWindow = condition.timeWindow || 5; // Default 5 minutes
    const windowStart = new Date(endTime.getTime() - timeWindow * 60 * 1000);

    // Get event count based on metric
    const eventCount = await this.getEventCount(condition.metric, windowStart, endTime);

    return eventCount >= condition.frequency;
  }

  // Evaluate pattern condition
  private async evaluatePatternCondition(
    condition: AlertCondition,
    startTime: Date,
    endTime: Date
  ): Promise<boolean> {
    if (!condition.pattern) return false;

    // Get recent logs and check for pattern
    const logs = await securityLogger.getRecentLogs(100, {
      sinceDate: startTime
    });

    // Check if any log matches the pattern
    return logs.some(log => {
      if (condition.metric === 'severity') {
        return log.severity === condition.pattern;
      }
      if (condition.metric === 'eventType') {
        return log.eventType === condition.pattern;
      }
      // General pattern matching
      if (!condition.pattern) return false;
      const pattern = new RegExp(condition.pattern, 'i');
      return pattern.test(JSON.stringify(log));
    });
  }

  // Evaluate combination condition
  private async evaluateCombinationCondition(
    condition: AlertCondition,
    startTime: Date,
    endTime: Date
  ): Promise<boolean> {
    if (!condition.conditions || condition.conditions.length === 0) return false;

    const results = await Promise.all(
      condition.conditions.map(c => this.evaluateCondition(c, startTime, endTime))
    );

    if (condition.operator === 'and') {
      return results.every(r => r);
    } else {
      return results.some(r => r);
    }
  }

  // Get metric value
  private async getMetricValue(metric: string, startTime: Date, endTime: Date): Promise<number> {
    const stats = await securityLogger.getStatistics(startTime);

    switch (metric) {
      case 'total_events':
        return stats.totalEvents;
      
      case 'critical_events':
        return stats.eventsBySeverity.critical;
      
      case 'error_rate':
        return stats.eventsBySeverity.error;
      
      case 'average_threat_score':
        return stats.averageThreatScore;
      
      case 'total_threat_score':
        // Sum of all threat scores in time window
        const logs = await securityLogger.getRecentLogs(1000, { sinceDate: startTime });
        return logs.reduce((sum, log) => sum + (parseInt(log.threatScore || '0')), 0);
      
      default:
        return 0;
    }
  }

  // Get event count
  private async getEventCount(metric: string, startTime: Date, endTime: Date): Promise<number> {
    const logs = await securityLogger.getRecentLogs(1000, {
      sinceDate: startTime
    });

    switch (metric) {
      case 'login_failure':
        return logs.filter(l => l.eventType === 'login_failure').length;
      
      case 'sql_injection':
        return logs.filter(l => l.eventType === 'sql_injection').length;
      
      case 'xss_attempt':
        return logs.filter(l => l.eventType === 'xss_attempt').length;
      
      case 'unique_attack_types':
        const uniqueTypes = new Set(logs.map(l => l.eventType));
        return uniqueTypes.size;
      
      case 'unique_ips':
        const uniqueIps = new Set(logs.filter(l => l.ipAddress).map(l => l.ipAddress));
        return uniqueIps.size;
      
      default:
        // Count events matching the metric as event type
        return logs.filter(l => l.eventType === metric).length;
    }
  }

  // Process triggered alert
  private async processAlert(trigger: AlertTrigger): Promise<void> {
    const alert = this.alerts.get(trigger.alertId);
    if (!alert) return;

    // Log the alert
    console.log(`[SECURITY ALERT] ${trigger.alertName} - Severity: ${trigger.severity}`);
    console.log(`Message: ${trigger.message}`);
    console.log(`Details:`, trigger.details);

    // Send notifications through configured channels
    const channels = (alert.notificationChannels as NotificationChannel[]) || [];
    
    for (const channel of channels) {
      await this.sendNotification(channel, trigger);
    }
  }

  // Map alert severity to logger severity
  private mapAlertSeverityToLoggerSeverity(severity: 'low' | 'medium' | 'high' | 'critical'): 'info' | 'warning' | 'error' | 'critical' {
    const mapping: Record<string, 'info' | 'warning' | 'error' | 'critical'> = {
      low: 'info',
      medium: 'warning',
      high: 'error',
      critical: 'critical'
    };
    return mapping[severity] || 'warning';
  }

  // Send notification through a channel
  private async sendNotification(channel: NotificationChannel, trigger: AlertTrigger): Promise<void> {
    try {
      switch (channel.type) {
        case 'console':
          console.warn(`[ALERT NOTIFICATION] ${trigger.alertName}`, trigger);
          break;
        
        case 'database':
          // Log to security logs with special event type
          await securityLogger.log({
            eventType: 'suspicious_activity',
            severity: this.mapAlertSeverityToLoggerSeverity(trigger.severity),
            metadata: {
              alertId: trigger.alertId,
              alertName: trigger.alertName,
              triggerDetails: trigger.details
            }
          });
          break;
        
        case 'email':
          // Email notification would be implemented here
          console.log(`[EMAIL ALERT] Would send to ${channel.config?.email}: ${trigger.alertName}`);
          break;
        
        case 'webhook':
          // Webhook notification would be implemented here
          if (channel.config?.webhookUrl) {
            console.log(`[WEBHOOK ALERT] Would POST to ${channel.config.webhookUrl}`, trigger);
            // In production, you would make an actual HTTP request here
          }
          break;
      }
    } catch (error) {
      console.error(`Error sending notification through ${channel.type}:`, error);
    }
  }

  // Update alert trigger information
  private async updateAlertTrigger(alertId: string): Promise<void> {
    try {
      const [alert] = await db
        .select()
        .from(securityAlerts)
        .where(eq(securityAlerts.id, alertId))
        .limit(1);
      
      if (alert) {
        const triggerCount = parseInt(alert.triggerCount || '0') + 1;
        
        await db
          .update(securityAlerts)
          .set({
            lastTriggeredAt: new Date(),
            triggerCount: triggerCount.toString(),
            updatedAt: new Date()
          })
          .where(eq(securityAlerts.id, alertId));
        
        // Update local cache
        const cachedAlert = this.alerts.get(alertId);
        if (cachedAlert) {
          cachedAlert.lastTriggeredAt = new Date();
          cachedAlert.triggerCount = triggerCount.toString();
        }
      }
    } catch (error) {
      console.error('Error updating alert trigger:', error);
    }
  }

  // Create custom alert
  async createAlert(alert: InsertSecurityAlert): Promise<SecurityAlert> {
    try {
      const [newAlert] = await db
        .insert(securityAlerts)
        .values(alert)
        .returning();
      
      // Reload alerts
      await this.loadAlerts();
      
      return newAlert;
    } catch (error) {
      console.error('Error creating alert:', error);
      throw error;
    }
  }

  // Update alert
  async updateAlert(id: string, updates: Partial<InsertSecurityAlert>): Promise<void> {
    try {
      await db
        .update(securityAlerts)
        .set({
          ...updates,
          updatedAt: new Date()
        })
        .where(eq(securityAlerts.id, id));
      
      // Reload alerts
      await this.loadAlerts();
    } catch (error) {
      console.error('Error updating alert:', error);
      throw error;
    }
  }

  // Delete alert
  async deleteAlert(id: string): Promise<void> {
    try {
      await db
        .delete(securityAlerts)
        .where(eq(securityAlerts.id, id));
      
      // Remove from cache
      this.alerts.delete(id);
    } catch (error) {
      console.error('Error deleting alert:', error);
      throw error;
    }
  }

  // Get alert statistics
  async getStatistics(): Promise<{
    totalAlerts: number;
    activeAlerts: number;
    recentTriggers: Array<{ name: string; lastTriggered: Date; count: number }>;
    alertsBySeverity: Record<string, number>;
  }> {
    try {
      const allAlerts = await db.select().from(securityAlerts);
      
      const stats = {
        totalAlerts: allAlerts.length,
        activeAlerts: allAlerts.filter(a => a.isActive === 'true').length,
        recentTriggers: [] as Array<{ name: string; lastTriggered: Date; count: number }>,
        alertsBySeverity: {
          low: 0,
          medium: 0,
          high: 0,
          critical: 0
        } as Record<string, number>
      };
      
      // Count by severity and get recent triggers
      allAlerts.forEach(alert => {
        stats.alertsBySeverity[alert.severity]++;
        
        if (alert.lastTriggeredAt) {
          stats.recentTriggers.push({
            name: alert.name,
            lastTriggered: new Date(alert.lastTriggeredAt),
            count: parseInt(alert.triggerCount || '0')
          });
        }
      });
      
      // Sort by most recent
      stats.recentTriggers.sort((a, b) => b.lastTriggered.getTime() - a.lastTriggered.getTime());
      stats.recentTriggers = stats.recentTriggers.slice(0, 10);
      
      return stats;
    } catch (error) {
      console.error('Error getting alert statistics:', error);
      return {
        totalAlerts: 0,
        activeAlerts: 0,
        recentTriggers: [],
        alertsBySeverity: { low: 0, medium: 0, high: 0, critical: 0 }
      };
    }
  }

  // Manual alert trigger (for testing)
  async triggerManualAlert(alertId: string): Promise<void> {
    const alert = this.alerts.get(alertId);
    if (!alert) {
      throw new Error('Alert not found');
    }

    const trigger: AlertTrigger = {
      alertId: alert.id,
      alertName: alert.name,
      severity: alert.severity as 'low' | 'medium' | 'high' | 'critical',
      message: `Manual trigger: ${alert.name}`,
      details: { manual: true, condition: alert.condition },
      timestamp: new Date()
    };

    await this.processAlert(trigger);
    await this.updateAlertTrigger(alertId);
  }

  // Shutdown the service
  async shutdown(): Promise<void> {
    this.stopMonitoring();
  }
}

// Export singleton instance
export const alertService = new AlertService();