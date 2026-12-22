import { Router } from 'express';
import { clientsRouter } from './routes/clients';
import { invitesRouter } from './routes/invites';
import { teamRouter } from './routes/team';

/** Every route of the agency features, under /api/ee. */
export const eeRouter: Router = Router();
eeRouter.use(teamRouter);
eeRouter.use(invitesRouter);
eeRouter.use(clientsRouter);
