/**
 * The applications this account has connected, and how to disconnect them.
 *
 *   GET    /api/oauth/connections            what currently has access
 *   DELETE /api/oauth/connections/:grantId   take it away
 *
 * Session-authenticated, not API-key authenticated, and deliberately so: this
 * is a person managing their own account from a browser. That also keeps it
 * under CSRF protection, which matters because revoking is state-changing and
 * one application should not be able to disconnect another.
 *
 * Granting access you cannot see or withdraw is not a finished feature, so
 * this ships with the OAuth flow rather than after it.
 */
import { Router, type Response } from 'express';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { listConnections, revokeConnection } from '../services/oauth/tokens';

const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get(
  '/api/oauth/connections',
  authenticateToken as never,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const connections = await listConnections(req.account!.actorId);
      return res.json({ connections });
    } catch (error: unknown) {
      console.error('List OAuth connections error:', (error as Error)?.message || error);
      return res.status(500).json({ message: 'Could not load connected applications' });
    }
  },
);

router.delete(
  '/api/oauth/connections/:grantId',
  authenticateToken as never,
  async (req: AuthenticatedRequest, res: Response) => {
    const { grantId } = req.params;
    if (!UUID_REGEX.test(grantId)) {
      return res.status(400).json({ message: 'Invalid connection id' });
    }

    try {
      const revoked = await revokeConnection(req.account!.actorId, grantId);
      if (!revoked) {
        // Also the answer when the grant belongs to somebody else: a 403 here
        // would confirm that an id exists.
        return res.status(404).json({ message: 'No such connection' });
      }
      return res.json({ revoked: true });
    } catch (error: unknown) {
      console.error('Revoke OAuth connection error:', (error as Error)?.message || error);
      return res.status(500).json({ message: 'Could not disconnect that application' });
    }
  },
);

export default router;
