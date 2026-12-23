import { Router } from 'express';
import { clientPortalRouter } from './routes/clientPortal';
import { clientReportRouter } from './routes/clientReport';
import { clientsRouter } from './routes/clients';
import { invitesRouter } from './routes/invites';
import { teamRouter } from './routes/team';

/** Every route of the agency features, under /api/ee. */
export const eeRouter: Router = Router();
eeRouter.use(teamRouter);
eeRouter.use(invitesRouter);
eeRouter.use(clientsRouter);
eeRouter.use(clientPortalRouter);
eeRouter.use(clientReportRouter);
