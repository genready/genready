import { Router, RequestHandler } from 'express';
import { authenticateToken, requireAdmin } from '../auth';
import { ipBlockService } from '../services/ipBlockService';
import { securityLogger } from '../services/securityLogger';
import { attackDetector } from '../services/attackDetector';
import { alertService } from '../services/alertService';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';

const router = Router();

// All routes require admin authentication
router.use(authenticateToken as RequestHandler);
router.use(requireAdmin as RequestHandler);

// ===== IP BLOCKING ROUTES =====

// Get all blocked IPs
router.get('/ips/blocked', async (req, res) => {
  try {
    const includeExpired = req.query.includeExpired === 'true';
    const blockedIps = await ipBlockService.getBlockedIps(includeExpired);
    res.json(blockedIps);
  } catch (error) {
    console.error('Error fetching blocked IPs:', error);
    res.status(500).json({ message: 'Failed to fetch blocked IPs' });
  }
});

// Get IP details
router.get('/ips/:ipAddress', async (req, res) => {
  try {
    const { ipAddress } = req.params;
    const ipDetails = await ipBlockService.getIpDetails(ipAddress);

    if (!ipDetails) {
      return res.status(404).json({ message: 'IP not found' });
    }

    res.json(ipDetails);
  } catch (error) {
    console.error('Error fetching IP details:', error);
    res.status(500).json({ message: 'Failed to fetch IP details' });
  }
});

// Block an IP manually
const blockIpSchema = z.object({
  ipAddress: z.string(),
  reason: z.string(),
  duration: z.number().optional(), // hours
});

router.post('/ips/block', async (req, res) => {
  try {
    const { ipAddress, reason, duration } = blockIpSchema.parse(req.body);
    const authReq = req as any;

    const ipBlock = await ipBlockService.blockIp(
      ipAddress,
      reason,
      duration,
      authReq.account?.actorId,
    );

    res.json({
      message: 'IP blocked successfully',
      ipBlock,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: 'Invalid request', errors: error.errors });
    }
    console.error('Error blocking IP:', error);
    res.status(500).json({ message: 'Failed to block IP' });
  }
});

// Unblock an IP
router.post('/ips/unblock', async (req, res) => {
  try {
    const { ipAddress } = req.body;
    const authReq = req as any;

    if (!ipAddress) {
      return res.status(400).json({ message: 'IP address is required' });
    }

    await ipBlockService.unblockIp(ipAddress, authReq.account?.actorId);

    res.json({ message: 'IP unblocked successfully' });
  } catch (error) {
    console.error('Error unblocking IP:', error);
    res.status(500).json({ message: 'Failed to unblock IP' });
  }
});

// Get IP blocking statistics
router.get('/ips/stats', async (req, res) => {
  try {
    const stats = await ipBlockService.getStatistics();
    res.json(stats);
  } catch (error) {
    console.error('Error fetching IP statistics:', error);
    res.status(500).json({ message: 'Failed to fetch statistics' });
  }
});

// ===== SECURITY LOGS ROUTES =====

// Get recent security logs
router.get('/logs', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit as string) || 100;
    const severity = req.query.severity as string;
    const eventType = req.query.eventType as string;
    const ipAddress = req.query.ipAddress as string;
    const userId = req.query.userId as string;
    const sinceHours = parseInt(req.query.sinceHours as string);

    const filters: any = {};
    if (severity) filters.severity = severity;
    if (eventType) filters.eventType = eventType;
    if (ipAddress) filters.ipAddress = ipAddress;
    if (userId) filters.userId = userId;
    if (sinceHours) {
      filters.sinceDate = new Date(Date.now() - sinceHours * 60 * 60 * 1000);
    }

    const logs = await securityLogger.getRecentLogs(limit, filters);
    res.json(logs);
  } catch (error) {
    console.error('Error fetching security logs:', error);
    res.status(500).json({ message: 'Failed to fetch security logs' });
  }
});

// Get security log statistics
router.get('/logs/stats', async (req, res) => {
  try {
    const sinceHours = parseInt(req.query.sinceHours as string);
    const sinceDate = sinceHours ? new Date(Date.now() - sinceHours * 60 * 60 * 1000) : undefined;

    const stats = await securityLogger.getStatistics(sinceDate);
    res.json(stats);
  } catch (error) {
    console.error('Error fetching log statistics:', error);
    res.status(500).json({ message: 'Failed to fetch statistics' });
  }
});

// Mark logs as resolved
router.post('/logs/resolve', async (req, res) => {
  try {
    const { logIds } = req.body;
    const authReq = req as any;

    if (!Array.isArray(logIds)) {
      return res.status(400).json({ message: 'logIds must be an array' });
    }

    await securityLogger.markResolved(logIds, authReq.account?.actorId);

    res.json({ message: 'Logs marked as resolved' });
  } catch (error) {
    console.error('Error resolving logs:', error);
    res.status(500).json({ message: 'Failed to resolve logs' });
  }
});

// ===== ATTACK PATTERNS ROUTES =====

// Get attack pattern statistics
router.get('/patterns/stats', async (req, res) => {
  try {
    const stats = await attackDetector.getStatistics();
    res.json(stats);
  } catch (error) {
    console.error('Error fetching pattern statistics:', error);
    res.status(500).json({ message: 'Failed to fetch statistics' });
  }
});

// Add custom attack pattern
const attackPatternSchema = z.object({
  name: z.string(),
  category: z.string(),
  pattern: z.string(),
  description: z.string().optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  threatScore: z.number(),
  isActive: z.boolean().optional(),
});

router.post('/patterns', async (req, res) => {
  try {
    const parsed = attackPatternSchema.parse(req.body);
    const pattern = {
      ...parsed,
      description: parsed.description ?? null,
      isActive: parsed.isActive ?? true,
    };
    const newPattern = await attackDetector.addPattern(pattern);

    res.json({
      message: 'Attack pattern added successfully',
      pattern: newPattern,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: 'Invalid pattern', errors: error.errors });
    }
    console.error('Error adding pattern:', error);
    res.status(500).json({ message: 'Failed to add pattern' });
  }
});

// Update attack pattern
router.patch('/patterns/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;

    await attackDetector.updatePattern(id, updates);

    res.json({ message: 'Pattern updated successfully' });
  } catch (error) {
    console.error('Error updating pattern:', error);
    res.status(500).json({ message: 'Failed to update pattern' });
  }
});

// ===== SECURITY ALERTS ROUTES =====

// Get alert statistics
router.get('/alerts/stats', async (req, res) => {
  try {
    const stats = await alertService.getStatistics();
    res.json(stats);
  } catch (error) {
    console.error('Error fetching alert statistics:', error);
    res.status(500).json({ message: 'Failed to fetch statistics' });
  }
});

// Create custom alert
const alertSchema = z.object({
  name: z.string(),
  alertType: z.string(),
  condition: z.any(), // Complex object - required
  severity: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  isActive: z.boolean().optional(),
  notificationChannels: limitedList(z.array(z.any()), 20).optional(),
  cooldownMinutes: z.number().optional(),
});

router.post('/alerts', async (req, res) => {
  try {
    const parsedAlert = alertSchema.parse(req.body);
    // Ensure condition is present
    if (!parsedAlert.condition) {
      return res.status(400).json({ message: 'Alert condition is required' });
    }
    const newAlert = await alertService.createAlert(parsedAlert as any);

    res.json({
      message: 'Alert created successfully',
      alert: newAlert,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: 'Invalid alert', errors: error.errors });
    }
    console.error('Error creating alert:', error);
    res.status(500).json({ message: 'Failed to create alert' });
  }
});

// Update alert
router.patch('/alerts/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;

    await alertService.updateAlert(id, updates);

    res.json({ message: 'Alert updated successfully' });
  } catch (error) {
    console.error('Error updating alert:', error);
    res.status(500).json({ message: 'Failed to update alert' });
  }
});

// Delete alert
router.delete('/alerts/:id', async (req, res) => {
  try {
    const { id } = req.params;

    await alertService.deleteAlert(id);

    res.json({ message: 'Alert deleted successfully' });
  } catch (error) {
    console.error('Error deleting alert:', error);
    res.status(500).json({ message: 'Failed to delete alert' });
  }
});

// Manually trigger an alert (for testing)
router.post('/alerts/:id/trigger', async (req, res) => {
  try {
    const { id } = req.params;

    await alertService.triggerManualAlert(id);

    res.json({ message: 'Alert triggered manually' });
  } catch (error) {
    console.error('Error triggering alert:', error);
    res.status(500).json({ message: 'Failed to trigger alert' });
  }
});

// ===== MAINTENANCE ROUTES =====

// Clean up old data
router.post('/maintenance/cleanup', async (req, res) => {
  try {
    const { violationDays = 30, logDays = 90 } = req.body;

    const violationsCleaned = await ipBlockService.cleanupOldViolations(violationDays);
    const logsCleaned = await securityLogger.cleanupOldLogs(logDays);

    res.json({
      message: 'Cleanup completed',
      violationsCleaned,
      logsCleaned,
    });
  } catch (error) {
    console.error('Error during cleanup:', error);
    res.status(500).json({ message: 'Failed to perform cleanup' });
  }
});

// Get overall security dashboard data
router.get('/dashboard', async (req, res) => {
  try {
    const [ipStats, logStats, patternStats, alertStats] = await Promise.all([
      ipBlockService.getStatistics(),
      securityLogger.getStatistics(),
      attackDetector.getStatistics(),
      alertService.getStatistics(),
    ]);

    const recentLogs = await securityLogger.getRecentLogs(10, {
      severity: ['error', 'critical'],
    });

    const blockedIps = await ipBlockService.getBlockedIps(false);

    res.json({
      overview: {
        blockedIps: ipStats.totalBlocked,
        totalViolations: ipStats.totalViolations,
        activeAlerts: alertStats.activeAlerts,
        criticalEvents: logStats.eventsBySeverity.critical,
        averageThreatScore: logStats.averageThreatScore,
      },
      ipBlocking: ipStats,
      logs: {
        stats: logStats,
        recent: recentLogs,
      },
      patterns: patternStats,
      alerts: alertStats,
      blockedIpList: blockedIps.slice(0, 10), // Top 10 blocked IPs
    });
  } catch (error) {
    console.error('Error fetching dashboard data:', error);
    res.status(500).json({ message: 'Failed to fetch dashboard data' });
  }
});

export default router;
