import rateLimit from 'express-rate-limit';

/**
 * Invites cost an email each. 20 an hour for one person, the signed-in
 * person and not the account, so a client portal login cannot spend the
 * budget of the owner. It runs after the owner and plan guards, so a
 * refused call costs nothing. Shared by the team invite routes and, later,
 * the client invite routes.
 */
export const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => req.account!.actorId,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  validate: { trustProxy: false },
  handler: (_req, res) =>
    res.status(429).json({
      code: 'TOO_MANY_INVITES',
      message: 'You sent 20 invites in the last hour. Try again later.',
    }),
});
