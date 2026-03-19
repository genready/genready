import { Router } from "express";
import { storage } from "../storage";
import { authenticateToken, type AuthenticatedRequest } from "../auth";
import { z } from "zod";
import { uploadImage, validateUploadedFile } from "../middleware/fileUpload";
import fs from 'fs/promises';
import path from 'path';

const router = Router();

// Upload avatar
router.post("/api/profile/avatar",
  authenticateToken as any,
  uploadImage,
  validateUploadedFile,
  async (req, res) => {
    try {
      const authReq = req as AuthenticatedRequest;
      if (!req.file) {
        return res.status(400).json({ message: "No file uploaded" });
      }

      const uploadsDir = path.join(process.cwd(), 'attached_assets', 'uploads', 'avatars');
      await fs.mkdir(uploadsDir, { recursive: true });

      const filePath = path.join(uploadsDir, req.file.filename);
      await fs.writeFile(filePath, req.file.buffer);

      const avatarUrl = `/attached_assets/uploads/avatars/${req.file.filename}?t=${Date.now()}`;

      const updatedUser = await storage.updateUser(authReq.user!.id, { avatar: avatarUrl });

      const { password, ...userResponse } = updatedUser;
      res.json({
        message: "Avatar uploaded successfully",
        user: {
          ...userResponse,
          hasPassword: !!password
        }
      });
    } catch (error) {
      console.error("Error uploading avatar:", error);
      res.status(500).json({ message: "Failed to upload avatar" });
    }
  }
);

// Change password (for password-based users only)
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password cannot exceed 128 characters")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one number")
    .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character")
});

router.post("/api/profile/change-password", authenticateToken as any, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.user!.id;

    const user = await storage.getUser(userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    if (!user.password) {
      return res.status(400).json({
        message: "Password change is not available for accounts that signed up with Google"
      });
    }

    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);

    const bcrypt = await import('bcrypt');
    const isValidPassword = await bcrypt.compare(currentPassword, user.password);

    if (!isValidPassword) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    const isSamePassword = await bcrypt.compare(newPassword, user.password);
    if (isSamePassword) {
      return res.status(400).json({ message: "New password must be different from current password" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await storage.updateUser(userId, { password: hashedPassword });

    res.json({ message: "Password changed successfully" });
  } catch (error) {
    console.error("Error changing password:", error);
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        message: error.errors[0]?.message || "Invalid password format"
      });
    }
    res.status(500).json({ message: "Failed to change password" });
  }
});

export default router;
