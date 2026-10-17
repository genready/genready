/**
 * WordPress plugin onboarding without an account (spec
 * docs/superpowers/specs/2026-10-16-wordpress-onboarding-v2-design.md, S11 to
 * S13). apiV1.ts mounts this router before apiKeyAuth: the routes read no API
 * key and no OAuth token. Only GET /wp/scans/:scanId reads Authorization, and
 * there it holds a scan token. /api/v1/ is in CSRF_SKIP_PATHS.
 *
 * Not in the public API reference (R16): server/tests/openapiCoverage.test.ts
 * leaves this file out.
 */
import { Router } from 'express';
import { requireWpOnboarding } from '../services/wpOnboarding/killSwitch';

const router = Router();

// The kill switch answers before any other work on every /wp route.
router.use('/wp', requireWpOnboarding);

export default router;
