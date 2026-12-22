import { Router } from 'express';
import { invitesRouter } from './routes/invites';
import { teamRouter } from './routes/team';

/** Every route of the agency features, under /api/ee. */
export const eeRouter: Router = Router();
eeRouter.use(teamRouter);
eeRouter.use(invitesRouter);
