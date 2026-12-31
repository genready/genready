import { Router, type Response } from 'express';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import {
  createWebhook,
  updateWebhook,
  deleteWebhook,
  listWebhooks,
  getWebhookDeliveries,
  sendTestWebhook,
} from '../services/webhookService';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { describeServerError } from '../utils/describeServerError';

const router = Router();

// All routes require session auth (cookie-based login)

/** More than there are events (WEBHOOK_EVENT_IDS), so a new event needs no change here. */
const MAX_EVENTS = 20;
const TOO_MANY_EVENTS = `Pick at most ${MAX_EVENTS} events`;

const webhookCreateSchema = z.object({
  apiKeyId: z.string().uuid('Invalid API key ID'),
  url: z.string().min(1, 'URL is required').max(2048),
  events: limitedList(z.array(z.string()), MAX_EVENTS, TOO_MANY_EVENTS).default([
    'report.completed',
  ]),
});

const webhookUpdateSchema = z.object({
  url: z.string().min(1).max(2048).optional(),
  events: limitedList(z.array(z.string()), MAX_EVENTS, TOO_MANY_EVENTS).optional(),
  active: z.boolean().optional(),
});

/**
 * POST /api/webhooks — Create a webhook for an API key
 */
router.post('/', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const body = webhookCreateSchema.parse(req.body);
    const { webhook, secret } = await createWebhook(
      body.apiKeyId,
      authReq.account!.actorId,
      body.url,
      body.events,
    );

    res.status(201).json({
      id: webhook.id,
      apiKeyId: webhook.apiKeyId,
      url: webhook.url,
      secret, // Shown once
      events: webhook.events,
      active: webhook.active,
      createdAt: webhook.createdAt,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ message: err.errors[0]?.message || 'Validation failed' });
    }
    const message = err instanceof Error ? err.message : 'Failed to create webhook';
    const status =
      message === 'API key not found'
        ? 404
        : message.includes('already exists') || message.includes('HTTPS')
          ? 400
          : 500;
    res.status(status).json({ message });
  }
});

/**
 * GET /api/webhooks — List user's webhooks
 */
router.get('/', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const webhooks = await listWebhooks(authReq.account!.actorId);
    res.json({
      webhooks: webhooks.map((w) => ({
        id: w.id,
        apiKeyId: w.apiKeyId,
        url: w.url,
        secret: 'whsec_****', // Fully masked — secret is shown only at creation
        events: w.events,
        active: w.active,
        failCount: w.failCount,
        lastDeliveryAt: w.lastDeliveryAt,
        lastDeliveryStatus: w.lastDeliveryStatus,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      })),
    });
  } catch (err) {
    console.error('List webhooks error:', err);
    res.status(500).json({ message: 'Failed to list webhooks' });
  }
});

/**
 * PATCH /api/webhooks/:id — Update a webhook
 */
router.patch('/:id', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const body = webhookUpdateSchema.parse(req.body);
    const updated = await updateWebhook(req.params.id, authReq.account!.actorId, body);

    res.json({
      id: updated.id,
      apiKeyId: updated.apiKeyId,
      url: updated.url,
      events: updated.events,
      active: updated.active,
      failCount: updated.failCount,
      updatedAt: updated.updatedAt,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ message: err.errors[0]?.message || 'Validation failed' });
    }
    const message = err instanceof Error ? err.message : 'Failed to update webhook';
    if (message.includes('not found')) return res.status(404).json({ message });
    if (message.includes('HTTPS')) return res.status(400).json({ message });
    console.error('[webhooks] Failed to update webhook:', describeServerError(err).message);
    res.status(500).json({ message });
  }
});

/**
 * DELETE /api/webhooks/:id — Delete a webhook
 */
router.delete('/:id', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const deleted = await deleteWebhook(req.params.id, authReq.account!.actorId);
    if (!deleted) return res.status(404).json({ message: 'Webhook not found' });

    res.json({ message: 'Webhook deleted' });
  } catch (err) {
    console.error('Delete webhook error:', err);
    res.status(500).json({ message: 'Failed to delete webhook' });
  }
});

/**
 * GET /api/webhooks/:id/deliveries — Delivery log
 */
router.get('/:id/deliveries', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const { deliveries, total } = await getWebhookDeliveries(
      req.params.id,
      authReq.account!.actorId,
      limit,
      offset,
    );

    res.json({ deliveries, total, page, totalPages: Math.ceil(total / limit) });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch deliveries';
    if (message.includes('not found')) return res.status(404).json({ message });
    console.error('[webhooks] Failed to fetch deliveries:', describeServerError(err).message);
    res.status(500).json({ message });
  }
});

/**
 * POST /api/webhooks/:id/test — Send test delivery
 */
router.post('/:id/test', authenticateToken as any, async (req: any, res: Response) => {
  try {
    const authReq = req as AuthenticatedRequest;
    if (!authReq.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    const result = await sendTestWebhook(req.params.id, authReq.account!.actorId);
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send test webhook';
    if (message.includes('not found')) return res.status(404).json({ message });
    console.error('[webhooks] Failed to send test webhook:', describeServerError(err).message);
    res.status(500).json({ message });
  }
});

export default router;
