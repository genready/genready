import { Router } from 'express';
import { buildPublicLists } from '../services/aiBots/publicLists';

const router = Router();

/**
 * The published addresses of the AI bots, for the WordPress plugin (one download a week).
 * Public: no login, no cookie, no parameter. It logs nothing of its own. The body goes out
 * as text so the request log does not copy it.
 */
router.get('/api/bot-lists.json', async (_req, res) => {
  const file = await buildPublicLists();
  res.set('Cache-Control', 'public, max-age=86400').type('json').send(JSON.stringify(file));
});

export default router;
