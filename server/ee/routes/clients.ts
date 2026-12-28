import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { limitedList } from '@shared/limitedList';
import { CLIENT_NAME_MAX } from '@shared/ee/agency';
import { authenticateToken } from '../../auth';
import { removeCachedPdfsForClient } from '../../utils/pdfCache';
import { requireAgencyPlan, requireTeamRole } from '../account';
import {
  ClientNotFoundError,
  createClient,
  createClientsFromNames,
  deleteClient,
  listClients,
  ownsClient,
  renameClient,
  setClientSites,
} from '../clients';
import { cancelInvite, createInvite, resendInvite } from '../invites';
import { removeMember } from '../membership';
import { answerError, notFound } from './answer';
import { sendInviteEmail } from './inviteMail';
import { inviteLimiter } from './limits';

export const clientsRouter = Router();

const BASE = '/api/ee/clients';
const uuid = z.string().uuid();
const errName = (err: unknown): string => (err instanceof Error ? err.name : 'unknown');

const nameBody = z.object({ name: z.string().trim().min(1).max(CLIENT_NAME_MAX) });
const sitesBody = z.object({ domainIds: limitedList(z.array(uuid), 50) });
const inviteBody = z.object({ email: z.string().trim().toLowerCase().email().max(255) });

const NAME_MESSAGE = `Enter a client name of 1 to ${CLIENT_NAME_MAX} characters.`;
const NO_CLIENT = 'This client was not found.';
const NO_INVITE = 'This invite does not exist, has expired, or was already used.';
const NO_LOGIN = 'This client login was not found.';

/**
 * Every client route: signed in, owner or member (a client user gets 403), an
 * Agency plan. The owner id of every read and write is req.account.ownerId.
 */
const guards = [authenticateToken as never, requireTeamRole, requireAgencyPlan];

/** The id of the client in the path, when it is a uuid of a client of this account. Else the answer is 404. */
async function clientIdOf(req: Request, res: Response): Promise<string | null> {
  const id = uuid.safeParse(req.params.id);
  if (!id.success || !(await ownsClient(req.account!.ownerId, id.data))) {
    notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
    return null;
  }
  return id.data;
}

function badBody(res: Response, message: string): void {
  res.status(400).json({ code: 'INVALID_BODY', message });
}

clientsRouter.get(BASE, ...guards, async (req, res) => {
  try {
    res.json({ clients: await listClients(req.account!.ownerId) });
  } catch (err) {
    answerError(res, 'clients read', err);
  }
});

clientsRouter.post(BASE, ...guards, async (req, res) => {
  const body = nameBody.safeParse(req.body);
  if (!body.success) return badBody(res, NAME_MESSAGE);
  try {
    res.status(201).json(await createClient(req.account!.ownerId, body.data.name));
  } catch (err) {
    answerError(res, 'client create', err);
  }
});

// Before /:id, so "from-names" is never read as a client id.
clientsRouter.post(`${BASE}/from-names`, ...guards, async (req, res) => {
  try {
    res.json(await createClientsFromNames(req.account!.ownerId));
  } catch (err) {
    answerError(res, 'clients from names', err);
  }
});

clientsRouter.patch(`${BASE}/:id`, ...guards, async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
  const body = nameBody.safeParse(req.body);
  if (!body.success) return badBody(res, NAME_MESSAGE);
  try {
    if (!(await renameClient(req.account!.ownerId, id.data, body.data.name))) {
      return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
    }
    res.json({ id: id.data, name: body.data.name });
  } catch (err) {
    answerError(res, 'client rename', err);
  }
});

clientsRouter.delete(`${BASE}/:id`, ...guards, async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  if (!id.success) return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
  try {
    if (!(await deleteClient(req.account!.ownerId, id.data))) {
      return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
    }
    // The cached report PDFs hold the client name and its sites. A failure never blocks the delete.
    try {
      await removeCachedPdfsForClient(req.account!.ownerId, id.data);
    } catch (err) {
      console.error(`[ee] client report cache removal failed (${errName(err)})`);
    }
    res.status(204).end();
  } catch (err) {
    answerError(res, 'client delete', err);
  }
});

clientsRouter.put(`${BASE}/:id/sites`, ...guards, async (req, res) => {
  const clientId = await clientIdOf(req, res);
  if (!clientId) return;
  const body = sitesBody.safeParse(req.body);
  if (!body.success) return badBody(res, 'Send a list of at most 50 site ids.');
  const domainIds = [...new Set(body.data.domainIds)];
  try {
    await setClientSites(req.account!.ownerId, clientId, domainIds);
    res.json({ domainIds });
  } catch (err) {
    if (err instanceof ClientNotFoundError) return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
    answerError(res, 'client sites', err);
  }
});

clientsRouter.post(`${BASE}/:id/invites`, ...guards, inviteLimiter, async (req, res) => {
  const clientId = await clientIdOf(req, res);
  if (!clientId) return;
  const body = inviteBody.safeParse(req.body);
  if (!body.success) return badBody(res, 'Enter a valid email address.');
  const account = req.account!;
  try {
    const { inviteId, token } = await createInvite({
      ownerId: account.ownerId,
      invitedBy: account.actorId,
      email: body.data.email,
      role: 'client',
      clientId,
      now: new Date(),
    });
    const emailSent = await sendInviteEmail(req, {
      token,
      email: body.data.email,
      role: 'client',
      clientId,
    });
    res.status(201).json({ inviteId, emailSent });
  } catch (err) {
    if (err instanceof ClientNotFoundError) return notFound(res, 'CLIENT_NOT_FOUND', NO_CLIENT);
    answerError(res, 'client invite create', err);
  }
});

clientsRouter.post(
  `${BASE}/:id/invites/:inviteId/resend`,
  ...guards,
  inviteLimiter,
  async (req, res) => {
    const clientId = await clientIdOf(req, res);
    if (!clientId) return;
    const inviteId = uuid.safeParse(req.params.inviteId);
    if (!inviteId.success) return notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
    try {
      const invite = await resendInvite(req.account!.ownerId, inviteId.data, new Date(), {
        role: 'client',
        clientId,
      });
      res.json({ emailSent: await sendInviteEmail(req, invite) });
    } catch (err) {
      answerError(res, 'client invite resend', err);
    }
  },
);

clientsRouter.delete(`${BASE}/:id/invites/:inviteId`, ...guards, async (req, res) => {
  const clientId = await clientIdOf(req, res);
  if (!clientId) return;
  const inviteId = uuid.safeParse(req.params.inviteId);
  if (!inviteId.success) return notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
  try {
    const gone = await cancelInvite(req.account!.ownerId, inviteId.data, {
      role: 'client',
      clientId,
    });
    if (!gone) return notFound(res, 'INVITE_NOT_FOUND', NO_INVITE);
    res.status(204).end();
  } catch (err) {
    answerError(res, 'client invite cancel', err);
  }
});

clientsRouter.delete(`${BASE}/:id/users/:userId`, ...guards, async (req, res) => {
  const clientId = await clientIdOf(req, res);
  if (!clientId) return;
  const userId = uuid.safeParse(req.params.userId);
  if (!userId.success) return notFound(res, 'NOT_FOUND', NO_LOGIN);
  try {
    if (!(await removeMember(req.account!.ownerId, userId.data, { role: 'client', clientId }))) {
      return notFound(res, 'NOT_FOUND', NO_LOGIN);
    }
    res.status(204).end();
  } catch (err) {
    answerError(res, 'client login remove', err);
  }
});
