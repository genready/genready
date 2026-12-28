import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { authenticateToken, CLEAR_AUTH_COOKIE_OPTIONS } from '../../auth';
import { requireAgencyPlan, requireOwner, requireTeamRole } from '../account';
import { cancelInvite, createInvite, resendInvite } from '../invites';
import { leaveTeam, removeMember } from '../membership';
import { setActiveMembers } from '../seats';
import { readTeamView } from '../teamView';
import { answerError, notFound } from './answer';
import { sendInviteEmail } from './inviteMail';
import { inviteLimiter } from './limits';

export const teamRouter = Router();

const BASE = '/api/ee/team';
const uuid = z.string().uuid();

const inviteBody = z.object({ email: z.string().trim().toLowerCase().email().max(255) });
// A bad id is a 400 here, never a database error.
const activeBody = z.object({ userIds: limitedList(z.array(uuid), 50) });

const NO_INVITE = 'This invite does not exist, has expired, or was already used.';

/** The view for the person of the request. Only the owner manages. */
async function viewFor(req: Request) {
  const account = req.account!;
  const view = await readTeamView(account, new Date());
  return { ...view, canManage: account.role === 'owner' };
}

teamRouter.get(BASE, authenticateToken as never, requireTeamRole, async (req, res) => {
  try {
    res.json(await viewFor(req));
  } catch (err) {
    answerError(res, 'team read', err);
  }
});

teamRouter.post(
  `${BASE}/invites`,
  authenticateToken as never,
  requireTeamRole,
  requireOwner,
  requireAgencyPlan,
  inviteLimiter,
  async (req, res) => {
    const body = inviteBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ code: 'INVALID_BODY', message: 'Enter a valid email address.' });
      return;
    }
    const account = req.account!;
    try {
      const { inviteId, token } = await createInvite({
        ownerId: account.ownerId,
        invitedBy: account.actorId,
        email: body.data.email,
        role: 'member',
        clientId: null,
        now: new Date(),
      });
      const emailSent = await sendInviteEmail(req, {
        token,
        email: body.data.email,
        role: 'member',
        clientId: null,
      });
      res.status(201).json({ inviteId, emailSent });
    } catch (err) {
      answerError(res, 'invite create', err);
    }
  },
);

teamRouter.post(
  `${BASE}/invites/:id/resend`,
  authenticateToken as never,
  requireTeamRole,
  requireOwner,
  inviteLimiter,
  async (req, res) => {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
    try {
      const invite = await resendInvite(req.account!.ownerId, id.data, new Date());
      res.json({ emailSent: await sendInviteEmail(req, invite) });
    } catch (err) {
      answerError(res, 'invite resend', err);
    }
  },
);

teamRouter.delete(
  `${BASE}/invites/:id`,
  authenticateToken as never,
  requireTeamRole,
  requireOwner,
  async (req, res) => {
    const id = uuid.safeParse(req.params.id);
    if (!id.success) return notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
    try {
      if (!(await cancelInvite(req.account!.ownerId, id.data))) {
        return notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
      }
      res.status(204).end();
    } catch (err) {
      answerError(res, 'invite cancel', err);
    }
  },
);

teamRouter.delete(
  `${BASE}/members/:userId`,
  authenticateToken as never,
  requireTeamRole,
  requireOwner,
  async (req, res) => {
    const userId = uuid.safeParse(req.params.userId);
    const none = () => notFound(res, 'NOT_FOUND', 'This member was not found.');
    if (!userId.success) return none();
    try {
      if (!(await removeMember(req.account!.ownerId, userId.data, { role: 'member' }))) {
        return none();
      }
      res.status(204).end();
    } catch (err) {
      answerError(res, 'member remove', err);
    }
  },
);

teamRouter.put(
  `${BASE}/active`,
  authenticateToken as never,
  requireTeamRole,
  requireOwner,
  requireAgencyPlan,
  async (req, res) => {
    const body = activeBody.safeParse(req.body);
    if (!body.success) {
      res
        .status(400)
        .json({ code: 'INVALID_BODY', message: 'Send a list of at most 50 member ids.' });
      return;
    }
    try {
      await setActiveMembers(req.account!.ownerId, body.data.userIds, new Date());
      res.json(await viewFor(req));
    } catch (err) {
      answerError(res, 'active pick', err);
    }
  },
);

/** Members and client users leave. This route is on the allowlist of a paused seat. */
teamRouter.post(
  `${BASE}/leave`,
  authenticateToken as never,
  async (req: Request, res: Response) => {
    const account = req.account!;
    if (account.role === 'owner') {
      res.status(400).json({
        code: 'OWNER_CANNOT_LEAVE',
        message: 'The owner of an account cannot leave it. Delete the account instead.',
      });
      return;
    }
    try {
      await leaveTeam(account.actorId);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      res.status(204).end();
    } catch (err) {
      answerError(res, 'team leave', err);
    }
  },
);
