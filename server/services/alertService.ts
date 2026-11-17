import { securityLogger } from './securityLogger';
import type { SecurityLog } from '@shared/schemas/security';
import { randomUUID } from 'crypto';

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

// Local in-memory type for security alerts
export interface SecurityAlertData {
  id: string;
  name: string;
  alertType: string;
  condition: AlertCondition;
  severity: string;
  isActive: boolean;
  notificationChannels: NotificationChannel[];
  cooldownMinutes: number;
  lastTriggeredAt: Date | null;
  triggerCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export type InsertSecurityAlert = Omit<
  SecurityAlertData,
  'id' | 'lastTriggeredAt' | 'triggerCount' | 'createdAt' | 'updatedAt'
>;

// Default alert configurations (in-memory constants)
const DEFAULT_ALERTS: InsertSecurityAlert[] = [
  {
    name: 'Critical Attack Detected',
    alertType: 'pattern',
    condition: {
      type: 'pattern',
      pattern: 'critical',
      metric: 'severity',
    },
    severity: 'critical',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 5,
  },
  {
    name: 'High Rate of Failed Logins',
    alertType: 'frequency',
    condition: {
      type: 'frequency',
      metric: 'login_failure',
      frequency: 10,
      timeWindow: 5,
    },
    severity: 'high',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 30,
  },
  {
    name: 'Brute Force Attack',
    alertType: 'frequency',
    condition: {
      type: 'frequency',
      metric: 'login_failure',
      frequency: 20,
      timeWindow: 10,
    },
    severity: 'critical',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 60,
  },
  {
    // One IP, at least 3 kinds of attack and a threat score of 200 in 10
    // minutes. Two separate conditions could not say "the same IP": they
    // counted every visitor together, and ordinary 401s, 403s and CSRF
    // failures from different people met them every 30 minutes.
    name: 'Multiple Attack Types from Same IP',
    alertType: 'frequency',
    condition: {
      type: 'frequency',
      metric: 'attack_types_from_one_ip',
      frequency: 3,
      threshold: 200,
      timeWindow: 10,
    },
    severity: 'critical',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 30,
  },
  {
    name: 'SQL Injection Campaign',
    alertType: 'frequency',
    condition: {
      type: 'frequency',
      metric: 'sql_injection',
      frequency: 5,
      timeWindow: 5,
    },
    severity: 'critical',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 60,
  },
  {
    name: 'XSS Attack Wave',
    alertType: 'frequency',
    condition: {
      type: 'frequency',
      metric: 'xss_attempt',
      frequency: 5,
      timeWindow: 5,
    },
    severity: 'critical',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 60,
  },
  {
    name: 'Unusual Traffic Spike',
    alertType: 'threshold',
    condition: {
      type: 'threshold',
      metric: 'request_rate',
      threshold: 1000,
      timeWindow: 1,
    },
    severity: 'medium',
    isActive: true,
    notificationChannels: [{ type: 'console' }],
    cooldownMinutes: 15,
  },
  {
    name: 'High Error Rate',
    alertType: 'threshold',
    condition: {
      type: 'threshold',
      metric: 'error_rate',
      threshold: 50,
      timeWindow: 5,
    },
    severity: 'high',
    isActive: true,
    notificationChannels: [{ type: 'console' }, { type: 'database' }],
    cooldownMinutes: 30,
  },
];

/**
 * A row an alert wrote when it fired (sendNotification, 'database' channel).
 * It records the alert, not an attack. Counting it made "Critical Attack
 * Detected" fire on its own row every five minutes: 1,068 times in the week
 * to 2026-11-17, against 32 real critical events.
 */
function writtenByAlert(log: SecurityLog): boolean {
  const metadata = log.metadata as { alertName?: unknown } | null;
  return Boolean(metadata?.alertName);
}

/** Rows that record what a visitor did. */
function visitorEvents(logs: SecurityLog[]): SecurityLog[] {
  return logs.filter((log) => !writtenByAlert(log));
}

/**
 * The most kinds of attack one IP tried, counting only IPs whose threat scores
 * add up to `minThreat`. An attack is a row the attack detector scored: a
 * refused request (401, 403) or a malformed one has no threat score.
 */
function mostAttackTypesFromOneIp(logs: SecurityLog[], minThreat: number): number {
  const byIp = new Map<string, { types: Set<string>; threat: number }>();
  for (const log of logs) {
    if (!log.ipAddress || log.threatScore == null) continue;
    const entry = byIp.get(log.ipAddress) ?? { types: new Set<string>(), threat: 0 };
    entry.types.add(log.eventType);
    entry.threat += log.threatScore;
    byIp.set(log.ipAddress, entry);
  }
  let most = 0;
  for (const { types, threat } of Array.from(byIp.values())) {
    if (threat >= minThreat) most = Math.max(most, types.size);
  }
  return most;
}

export class AlertService {
  private alerts: Map<string, SecurityAlertData> = new Map();
  private lastCheckTime: Date = new Date();
  private checkInterval: NodeJS.Timeout | null = null;
  private readonly checkIntervalMs = 300000; // 5 minutes

  constructor() {
    // Initialize with default alerts and start monitoring
    this.loadDefaultAlerts();
    this.startMonitoring();
  }

  // Load default alerts into memory
  private loadDefaultAlerts(): void {
    const now = new Date();
    DEFAULT_ALERTS.forEach((alertDef) => {
      const id = randomUUID();
      this.alerts.set(id, {
        ...alertDef,
        id,
        lastTriggeredAt: null,
        triggerCount: 0,
        createdAt: now,
        updatedAt: now,
      });
    });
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
      if (!alert.isActive) continue;
      try {
        // Check cooldown
        if (alert.lastTriggeredAt) {
          const cooldownMs = alert.cooldownMinutes * 60 * 1000;
          const lastTriggered = new Date(alert.lastTriggeredAt);
          if (now.getTime() - lastTriggered.getTime() < cooldownMs) {
            continue; // Skip this alert, still in cooldown
          }
        }

        // Check alert condition
        const triggered = await this.evaluateCondition(alert.condition, this.lastCheckTime, now);

        if (triggered) {
          triggeredAlerts.push({
            alertId: alert.id,
            alertName: alert.name,
            severity: alert.severity as 'low' | 'medium' | 'high' | 'critical',
            message: `Security alert triggered: ${alert.name}`,
            details: alert.condition,
            timestamp: now,
          });

          // Update alert trigger info in memory
          alert.lastTriggeredAt = now;
          alert.triggerCount++;
          alert.updatedAt = now;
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
    endTime: Date,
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
    endTime: Date,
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
    endTime: Date,
  ): Promise<boolean> {
    if (!condition.metric || condition.frequency === undefined) return false;

    const timeWindow = condition.timeWindow || 5; // Default 5 minutes
    const windowStart = new Date(endTime.getTime() - timeWindow * 60 * 1000);

    // Get event count based on metric
    const eventCount = await this.getEventCount(condition.metric, windowStart, endTime, condition);

    return eventCount >= condition.frequency;
  }

  // Evaluate pattern condition
  private async evaluatePatternCondition(
    condition: AlertCondition,
    startTime: Date,
    endTime: Date,
  ): Promise<boolean> {
    if (!condition.pattern) return false;

    // Get recent logs and check for pattern
    const logs = visitorEvents(
      await securityLogger.getRecentLogs(100, {
        sinceDate: startTime,
      }),
    );

    // Check if any log matches the pattern
    return logs.some((log) => {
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
    endTime: Date,
  ): Promise<boolean> {
    if (!condition.conditions || condition.conditions.length === 0) return false;

    const results = await Promise.all(
      condition.conditions.map((c) => this.evaluateCondition(c, startTime, endTime)),
    );

    if (condition.operator === 'and') {
      return results.every((r) => r);
    } else {
      return results.some((r) => r);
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

      case 'total_threat_score': {
        // Sum of all threat scores in time window
        const logs = visitorEvents(
          await securityLogger.getRecentLogs(1000, { sinceDate: startTime }),
        );
        return logs.reduce((sum, log) => sum + (log.threatScore ?? 0), 0);
      }

      default:
        return 0;
    }
  }

  // Get event count
  private async getEventCount(
    metric: string,
    startTime: Date,
    endTime: Date,
    condition?: AlertCondition,
  ): Promise<number> {
    const logs = visitorEvents(
      await securityLogger.getRecentLogs(1000, {
        sinceDate: startTime,
      }),
    );

    switch (metric) {
      case 'attack_types_from_one_ip':
        return mostAttackTypesFromOneIp(logs, condition?.threshold ?? 0);

      case 'login_failure':
        return logs.filter((l) => l.eventType === 'login_failure').length;

      case 'sql_injection':
        return logs.filter((l) => l.eventType === 'sql_injection').length;

      case 'xss_attempt':
        return logs.filter((l) => l.eventType === 'xss_attempt').length;

      case 'unique_attack_types': {
        const uniqueTypes = new Set(logs.map((l) => l.eventType));
        return uniqueTypes.size;
      }

      case 'unique_ips': {
        const uniqueIps = new Set(logs.filter((l) => l.ipAddress).map((l) => l.ipAddress));
        return uniqueIps.size;
      }

      default:
        // Count events matching the metric as event type
        return logs.filter((l) => l.eventType === metric).length;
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
    const channels = alert.notificationChannels || [];

    for (const channel of channels) {
      await this.sendNotification(channel, trigger);
    }
  }

  // Map alert severity to logger severity
  private mapAlertSeverityToLoggerSeverity(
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

  // Send notification through a channel
  private async sendNotification(
    channel: NotificationChannel,
    trigger: AlertTrigger,
  ): Promise<void> {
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
              triggerDetails: trigger.details,
            },
          });
          break;

        case 'email':
          console.log(`[EMAIL ALERT] Would send to ${channel.config?.email}: ${trigger.alertName}`);
          break;

        case 'webhook':
          if (channel.config?.webhookUrl) {
            console.log(`[WEBHOOK ALERT] Would POST to ${channel.config.webhookUrl}`, trigger);
          }
          break;
      }
    } catch (error) {
      console.error(`Error sending notification through ${channel.type}:`, error);
    }
  }

  // Create custom alert (in-memory only)
  async createAlert(alert: InsertSecurityAlert): Promise<SecurityAlertData> {
    const now = new Date();
    const id = randomUUID();
    const newAlert: SecurityAlertData = {
      ...alert,
      id,
      lastTriggeredAt: null,
      triggerCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.alerts.set(id, newAlert);
    return newAlert;
  }

  // Update alert (in-memory only)
  async updateAlert(id: string, updates: Partial<InsertSecurityAlert>): Promise<void> {
    const existing = this.alerts.get(id);
    if (existing) {
      Object.assign(existing, updates, { updatedAt: new Date() });
    }
  }

  // Delete alert (in-memory only)
  async deleteAlert(id: string): Promise<void> {
    this.alerts.delete(id);
  }

  // Get alert statistics (in-memory)
  async getStatistics(): Promise<{
    totalAlerts: number;
    activeAlerts: number;
    recentTriggers: Array<{ name: string; lastTriggered: Date; count: number }>;
    alertsBySeverity: Record<string, number>;
  }> {
    const allAlerts = Array.from(this.alerts.values());

    const stats = {
      totalAlerts: allAlerts.length,
      activeAlerts: allAlerts.filter((a) => a.isActive).length,
      recentTriggers: [] as Array<{ name: string; lastTriggered: Date; count: number }>,
      alertsBySeverity: {
        low: 0,
        medium: 0,
        high: 0,
        critical: 0,
      } as Record<string, number>,
    };

    allAlerts.forEach((alert) => {
      stats.alertsBySeverity[alert.severity] = (stats.alertsBySeverity[alert.severity] || 0) + 1;

      if (alert.lastTriggeredAt) {
        stats.recentTriggers.push({
          name: alert.name,
          lastTriggered: new Date(alert.lastTriggeredAt),
          count: alert.triggerCount,
        });
      }
    });

    // Sort by most recent
    stats.recentTriggers.sort((a, b) => b.lastTriggered.getTime() - a.lastTriggered.getTime());
    stats.recentTriggers = stats.recentTriggers.slice(0, 10);

    return stats;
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
      timestamp: new Date(),
    };

    await this.processAlert(trigger);
    alert.lastTriggeredAt = new Date();
    alert.triggerCount++;
    alert.updatedAt = new Date();
  }

  // Shutdown the service
  async shutdown(): Promise<void> {
    this.stopMonitoring();
  }
}

// Export singleton instance
export const alertService = new AlertService();
