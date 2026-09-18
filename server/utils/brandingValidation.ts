/**
 * Zod schemas for white-label branding input. Deliberately pure - importing
 * only `zod` - so that a test (or anything else) can validate a brandColor
 * or clientName without dragging in Express, storage, auth, or the rest of
 * the application graph. See server/routes/profile.ts and
 * server/routes/domains.ts for the routes that consume these.
 */
import { z } from 'zod';

export const brandColorSchema = z.object({
  // Empty string clears the colour. Strict six-digit hex only: the value is
  // interpolated into a style attribute in the print document, so anything
  // looser is an injection surface.
  brandColor: z
    .string()
    .trim()
    .refine((v) => v === '' || /^#[0-9a-fA-F]{6}$/.test(v), 'Use a hex colour like #1d4ed8'),
});

export const clientNameSchema = z.object({
  clientName: z.string().trim().max(120, 'Client name cannot exceed 120 characters'),
});
