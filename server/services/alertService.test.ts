/**
 * The security alerts fed themselves. An alert that fires writes a security
 * log row with severity "critical"; "Critical Attack Detected" looks for any
 * critical row since the last check, found that row five minutes later, fired,
 * and wrote the next one. From 2026-11-10 to 2026-11-17 it fired 1,068 times
 * while 32 real critical events were logged.
 *
 * "Multiple Attack Types from Same IP" counted event types and threat scores
 * over all visitors together, so ordinary 401s, 403s and CSRF failures from
 * different people met it every 30 minutes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const logs: Array<Record<string, unknown>> = [];
const written: Array<Record<string, any>> = [];

vi.mock('./securityLogger', () => ({
  securityLogger: {
    getRecentLogs: vi.fn(async () => logs),
    getStatistics: vi.fn(async () => ({
      totalEvents: 0,
      eventsBySeverity: { info: 0, warning: 0, error: 0, critical: 0 },
      eventsByType: {},
      topIpAddresses: [],
      topUsers: [],
      averageThreatScore: 0,
    })),
    log: vi.fn(async (event: Record<string, any>) => {
      written.push(event);
    }),
  },
}));

import { AlertService } from './alertService';

let service: AlertService;

function row(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    eventType: 'unauthorized_access',
    severity: 'warning',
    ipAddress: '203.0.113.1',
    threatScore: null,
    metadata: {},
    createdAt: new Date(),
    ...fields,
  };
}

function firedAlerts(): string[] {
  return written.map((e) => e.metadata?.alertName).filter(Boolean);
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  logs.length = 0;
  written.length = 0;
  service = new AlertService();
});

afterEach(async () => {
  await service.shutdown();
  vi.restoreAllMocks();
});

describe('Critical Attack Detected', () => {
  it('fires on a real critical event', async () => {
    logs.push(row({ eventType: 'path_traversal', severity: 'critical', threatScore: 100 }));
    await service.checkAlerts();
    expect(firedAlerts()).toContain('Critical Attack Detected');
  });

  it('does not fire on the row an earlier alert wrote', async () => {
    logs.push(
      row({
        eventType: 'suspicious_activity',
        severity: 'critical',
        ipAddress: null,
        metadata: { alertName: 'Critical Attack Detected', alertId: 'x' },
      }),
    );
    await service.checkAlerts();
    expect(firedAlerts()).not.toContain('Critical Attack Detected');
  });
});

describe('Multiple Attack Types from Same IP', () => {
  it('fires when one IP tries three kinds of attack with enough threat', async () => {
    logs.push(
      row({ eventType: 'sql_injection', ipAddress: '198.51.100.7', threatScore: 80 }),
      row({ eventType: 'xss_attempt', ipAddress: '198.51.100.7', threatScore: 85 }),
      row({ eventType: 'path_traversal', ipAddress: '198.51.100.7', threatScore: 100 }),
    );
    await service.checkAlerts();
    expect(firedAlerts()).toContain('Multiple Attack Types from Same IP');
  });

  it('does not fire when the three kinds come from three IPs', async () => {
    logs.push(
      row({ eventType: 'sql_injection', ipAddress: '198.51.100.7', threatScore: 80 }),
      row({ eventType: 'xss_attempt', ipAddress: '198.51.100.8', threatScore: 85 }),
      row({ eventType: 'path_traversal', ipAddress: '198.51.100.9', threatScore: 100 }),
    );
    await service.checkAlerts();
    expect(firedAlerts()).not.toContain('Multiple Attack Types from Same IP');
  });

  it('does not count refused requests, which carry no threat score, as attacks', async () => {
    logs.push(
      row({ eventType: 'unauthorized_access', ipAddress: '198.51.100.7' }),
      row({ eventType: 'forbidden_access', ipAddress: '198.51.100.7' }),
      row({ eventType: 'malformed_request', ipAddress: '198.51.100.7' }),
      ...Array.from({ length: 5 }, () =>
        row({ eventType: 'csrf_attempt', ipAddress: '198.51.100.7', threatScore: 50 }),
      ),
    );
    await service.checkAlerts();
    expect(firedAlerts()).not.toContain('Multiple Attack Types from Same IP');
  });

  it('does not count rows that alerts wrote', async () => {
    logs.push(
      row({ eventType: 'sql_injection', ipAddress: '198.51.100.7', threatScore: 150 }),
      row({ eventType: 'xss_attempt', ipAddress: '198.51.100.7', threatScore: 85 }),
      row({
        eventType: 'suspicious_activity',
        severity: 'critical',
        ipAddress: '198.51.100.7',
        threatScore: 100,
        metadata: { alertName: 'SQL Injection Campaign' },
      }),
    );
    await service.checkAlerts();
    expect(firedAlerts()).not.toContain('Multiple Attack Types from Same IP');
  });
});
