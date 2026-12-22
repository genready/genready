import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { storage } from '../storage';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { verifyEmailLink } from '../services/emailLinkToken';
import { safe } from '../services/emailNotifications';

const router = Router();

const UNSUBSCRIBE_PATH = '/api/email/regression-alerts/unsubscribe';
const PURPOSE = 'regression-alerts-unsubscribe' as const;

// The person must be signed in. CSRF covers this route like the other profile routes.
const regressionEmailsSchema = z.object({ enabled: z.boolean() });

router.put('/api/profile/regression-emails', authenticateToken as any, async (req, res) => {
  const parsed = regressionEmailsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: 'enabled must be true or false' });
  }
  try {
    const { enabled } = parsed.data;
    await storage.updateUser((req as AuthenticatedRequest).account!.actorId, {
      regressionEmails: enabled,
    });
    res.json({ enabled });
  } catch (error) {
    console.error('Error updating regression email setting:', error);
    res.status(500).json({ message: 'Failed to update regression email setting' });
  }
});

/**
 * The unsubscribe link in the email. It has no session: the HMAC in the URL
 * proves the link came from us. Keyed on the IP, 20 requests per 15 minutes.
 */
const unsubscribeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (_req, res) => sendPage(res, 429, 'Too many requests. Try again in a few minutes.'),
});

function sendPage(res: Response, status: number, body: string) {
  res
    .status(status)
    .set({ 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' })
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
        `<meta name="viewport" content="width=device-width, initial-scale=1">` +
        `<meta name="robots" content="noindex, nofollow"><title>GenReady</title>` +
        `<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#0f172a}` +
        `button{font:inherit;padding:.6rem 1.1rem;border:0;border-radius:.4rem;background:#0f172a;color:#fff;cursor:pointer}` +
        `a{color:#0f172a}</style></head><body>${body}</body></html>`,
    );
}

/** The verified user id, or null when the link is missing, malformed or forged. Touches no storage. */
function verifiedUserId(req: Request): { userId: string; token: string } | null {
  const { u, t } = req.query;
  if (typeof u !== 'string' || typeof t !== 'string') return null;
  if (!z.string().uuid().safeParse(u).success) return null;
  if (!verifyEmailLink(u, PURPOSE, t)) return null;
  return { userId: u, token: t };
}

const INVALID_LINK = '<p>This link is not valid.</p>';

router.get(UNSUBSCRIBE_PATH, unsubscribeLimiter, (req: Request, res: Response) => {
  const link = verifiedUserId(req);
  if (!link) return sendPage(res, 400, INVALID_LINK);
  const action = `${UNSUBSCRIBE_PATH}?u=${encodeURIComponent(link.userId)}&t=${encodeURIComponent(link.token)}`;
  sendPage(
    res,
    200,
    `<h1>Regression alerts</h1>` +
      `<form method="post" action="${safe(action)}"><button type="submit">Turn off regression alerts</button></form>`,
  );
});

// Mail clients post here for RFC 8058 one-click, with the body List-Unsubscribe=One-Click.
router.post(UNSUBSCRIBE_PATH, unsubscribeLimiter, async (req: Request, res: Response) => {
  const link = verifiedUserId(req);
  if (!link) return sendPage(res, 400, INVALID_LINK);
  try {
    await storage.updateUser(link.userId, { regressionEmails: false });
  } catch (error) {
    // Log the failure only: the URL and the token stay out of the log.
    console.error(
      'Error turning off regression alerts:',
      error instanceof Error ? error.message : 'unknown',
    );
    return sendPage(res, 500, '<p>Something went wrong. Try again later.</p>');
  }
  sendPage(
    res,
    200,
    `<h1>Regression alerts are off.</h1>` +
      `<p>You can turn them on again in your account settings.</p>` +
      `<p><a href="/profile/account">Open account settings</a></p>`,
  );
});

export default router;
