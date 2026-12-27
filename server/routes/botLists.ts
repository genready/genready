import { Router } from 'express';
import { buildPublicLists } from '../services/aiBots/publicLists';

// Exact path only. Express matches without case and with a slash at the end by default, but
// the session cookie skips the exact path (`isPublicFile`): another spelling would get a
// cookie and a public cache header together, and a shared cache could give the session of
// one client to others.
const router = Router({ caseSensitive: true, strict: true });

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
