import { Router, type Request, type Response } from 'express';
import { INTERNAL_COOKIE, requestSignals } from '../services/traffic';
import { secureCookies } from '../utils/ownAddress';

const router = Router();

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const PATH = '/internal-browser';

/** The script of Umami sends nothing when this key exists. */
const UMAMI_SCRIPT = {
  on: "localStorage.setItem('umami.disabled', '1')",
  off: "localStorage.removeItem('umami.disabled')",
};

function page(internal: boolean, script: string): string {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>Internal browser</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#0f172a">` +
    `<h1 style="font-size:1.35rem">Internal browser</h1>` +
    `<p>This browser is ${internal ? 'internal. We do not count its visits.' : 'not internal. We count its visits.'}</p>` +
    `<p><a href="${PATH}?set=on">Mark as internal</a> | <a href="${PATH}?set=off">Remove the mark</a></p>` +
    `${script}</body></html>`
  );
}

/**
 * GET /internal-browser?set=on|off marks a browser of our own team or of an
 * agent that works for us, so that nobody mistakes its visits for customers.
 * It has no login: an agent must be able to use it, and a stranger who opens
 * it only hides their own visits.
 */
router.get(PATH, (req: Request, res: Response) => {
  const set = req.query.set === 'on' || req.query.set === 'off' ? req.query.set : null;
  const options = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: secureCookies(),
    path: '/',
  };
  if (set === 'on') res.cookie(INTERNAL_COOKIE, '1', { ...options, maxAge: ONE_YEAR_MS });
  if (set === 'off') res.clearCookie(INTERNAL_COOKIE, options);

  const internal = set ? set === 'on' : requestSignals(req).internalBrowser === true;
  const script = set
    ? `<script nonce="${res.locals.cspNonce ?? ''}">try { ${UMAMI_SCRIPT[set]} } catch {}</script>`
    : '';
  res
    .status(200)
    .set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' })
    .type('html')
    .send(page(internal, script));
});

export default router;
