import { Router, type Response, type NextFunction } from 'express';
import { storage } from '../storage';
import { authenticateToken, type AuthenticatedRequest } from '../auth';
import { z } from 'zod';
import { marketingConsentColumns, withMarketingConsentFlag } from '@shared/marketingConsent';
import { uploadImage, validateUploadedFile } from '../middleware/fileUpload';
import { hasFeature } from '@shared/plans';
import { getClientIp } from '../middleware/securityMiddleware';
import { brandColorSchema, clientNameSchema } from '../utils/brandingValidation';
import fs from 'fs/promises';
import path from 'path';

// Re-exported for backward compatibility: nothing should depend on these
// coming from this module going forward (see server/utils/brandingValidation.ts).
export { brandColorSchema, clientNameSchema };

const router = Router();

/**
 * Gate white-label branding endpoints to plans that hold report.whiteLabel
 * (Agency/internal) plus admins. Mirrors the entitlement check the PDF route
 * uses so the settings UI and the export stay in lockstep.
 */
function requireWhiteLabel(req: any, res: Response, next: NextFunction) {
  const authReq = req as AuthenticatedRequest;
  const plan = authReq.account?.plan ?? 'free';
  if (!hasFeature(plan, 'report.whiteLabel')) {
    return res.status(403).json({
      message: 'White-label branding is available on the Agency plan.',
      code: 'FEATURE_LOCKED',
      feature: 'report.whiteLabel',
    });
  }
  next();
}

function sanitizeUser(user: any) {
  const { password, ...rest } = user;
  return { ...withMarketingConsentFlag(rest), hasPassword: !!password };
}

/**
 * The branding routes write the owner's row, and a team member may call them.
 * The answer carries the branding fields only, never the rest of the owner's row.
 */
function brandingFields(user: {
  brandName: string | null;
  brandLogo: string | null;
  brandColor: string | null;
}) {
  return { brandName: user.brandName, brandLogo: user.brandLogo, brandColor: user.brandColor };
}

// Marketing consent (GDPR): store the time and the exact text, or clear both.
// The person must be signed in. CSRF covers this route like the other profile routes.
const marketingConsentSchema = z.object({ consent: z.boolean() });

router.put('/api/profile/marketing-consent', authenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const { consent } = marketingConsentSchema.parse(req.body);
    await storage.updateUser(authReq.account!.actorId, marketingConsentColumns(consent));
    res.json({ consent });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: 'consent must be true or false' });
    }
    console.error('Error updating marketing consent:', error);
    res.status(500).json({ message: 'Failed to update marketing consent' });
  }
});

// Upload avatar
router.post(
  '/api/profile/avatar',
  authenticateToken as any,
  uploadImage,
  validateUploadedFile,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
      }

      const uploadsDir = path.join(process.cwd(), 'attached_assets', 'uploads', 'avatars');
      await fs.mkdir(uploadsDir, { recursive: true });

      const filePath = path.join(uploadsDir, req.file.filename);
      await fs.writeFile(filePath, req.file.buffer);

      const avatarUrl = `/attached_assets/uploads/avatars/${req.file.filename}?t=${Date.now()}`;

      const updatedUser = await storage.updateUser(authReq.account!.actorId, { avatar: avatarUrl });

      const { password, ...userRecord } = updatedUser;
      const userResponse = withMarketingConsentFlag(userRecord);
      res.json({
        message: 'Avatar uploaded successfully',
        user: {
          ...userResponse,
          hasPassword: !!password,
        },
      });
    } catch (error) {
      console.error('Error uploading avatar:', error);
      res.status(500).json({ message: 'Failed to upload avatar' });
    }
  },
);

// ── White-label branding (Agency) ──────────────────────────────────────────

const brandNameSchema = z.object({
  // Empty string clears the custom brand (falls back to account name at render).
  brandName: z.string().trim().max(120, 'Brand name cannot exceed 120 characters'),
});

const brandingSchema = brandNameSchema.extend({
  brandColor: brandColorSchema.shape.brandColor.optional(),
});

// Update the company/brand name and accent colour shown on white-label PDFs
router.post(
  '/api/profile/branding',
  authenticateToken as any,
  requireWhiteLabel,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const { brandName, brandColor } = brandingSchema.parse(req.body);
      const updated = await storage.updateUser(authReq.account!.ownerId, {
        brandName: brandName.length > 0 ? brandName : null,
        ...(brandColor !== undefined
          ? { brandColor: brandColor.length > 0 ? brandColor : null }
          : {}),
      });
      res.json({ message: 'Branding updated', user: brandingFields(updated) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: error.errors[0]?.message || 'Invalid brand name' });
      }
      console.error('Error updating branding:', error);
      res.status(500).json({ message: 'Failed to update branding' });
    }
  },
);

// Upload a brand logo shown on white-label PDF cover pages
router.post(
  '/api/profile/brand-logo',
  authenticateToken as any,
  requireWhiteLabel,
  uploadImage,
  validateUploadedFile,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!req.file) {
        return res.status(400).json({ message: 'No file uploaded' });
      }

      const uploadsDir = path.join(process.cwd(), 'attached_assets', 'uploads', 'logos');
      await fs.mkdir(uploadsDir, { recursive: true });

      const filePath = path.join(uploadsDir, req.file.filename);
      await fs.writeFile(filePath, req.file.buffer);

      const brandLogo = `/attached_assets/uploads/logos/${req.file.filename}?t=${Date.now()}`;
      const updated = await storage.updateUser(authReq.account!.ownerId, { brandLogo });

      res.json({ message: 'Logo uploaded', user: brandingFields(updated) });
    } catch (error) {
      console.error('Error uploading brand logo:', error);
      res.status(500).json({ message: 'Failed to upload logo' });
    }
  },
);

// Remove the brand logo
router.delete(
  '/api/profile/brand-logo',
  authenticateToken as any,
  requireWhiteLabel,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      const current = await storage.getUser(authReq.account!.ownerId);
      const updated = await storage.updateUser(authReq.account!.ownerId, { brandLogo: null });

      // Best-effort delete of the underlying file (strip the ?t= cache-buster).
      const rel = (current?.brandLogo || '').split('?')[0];
      if (rel.startsWith('/attached_assets/uploads/logos/')) {
        fs.unlink(path.join(process.cwd(), rel.replace(/^\//, ''))).catch(() => {});
      }

      res.json({ message: 'Logo removed', user: brandingFields(updated) });
    } catch (error) {
      console.error('Error removing brand logo:', error);
      res.status(500).json({ message: 'Failed to remove logo' });
    }
  },
);

// Change password (for password-based users only)
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
});

router.post('/api/profile/change-password', authenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.account!.actorId;

    const user = await storage.getUser(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    if (!user.password) {
      return res.status(400).json({
        message: 'Password change is not available for accounts that signed up with Google',
      });
    }

    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);

    const bcrypt = await import('bcrypt');
    const isValidPassword = await bcrypt.compare(currentPassword, user.password);

    if (!isValidPassword) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }

    const isSamePassword = await bcrypt.compare(newPassword, user.password);
    if (isSamePassword) {
      return res
        .status(400)
        .json({ message: 'New password must be different from current password' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await storage.updateUser(userId, { password: hashedPassword });

    // A password change is how an owner removes an intruder, so it ends every
    // other session, any open reset link, and the API keys and OAuth (MCP)
    // connections. The session that made the change stays signed in
    // (security audit run-2).
    await storage.deleteOtherSessions(userId, req.cookies['auth-token']);
    await storage.invalidatePasswordResetTokensForUser(userId);
    await storage.revokeApiCredentialsForUser(userId);

    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    console.error('Error changing password:', error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        message: error.errors[0]?.message || 'Invalid password format',
      });
    }
    res.status(500).json({ message: 'Failed to change password' });
  }
});

export default router;
