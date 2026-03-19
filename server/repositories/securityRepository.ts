import {
  passwordResetTokens,
  type PasswordResetToken,
  type InsertPasswordResetToken,
} from '@shared/schemas/auth';
import { securityLogs } from '@shared/schemas/security';
import { db } from '../db';
import { eq, sql, and, lt } from 'drizzle-orm';

export class SecurityRepository {
  // Password Reset methods
  async createPasswordResetToken(tokenData: InsertPasswordResetToken): Promise<PasswordResetToken> {
    const [token] = await db.insert(passwordResetTokens).values(tokenData).returning();
    return token;
  }

  async getPasswordResetToken(token: string): Promise<PasswordResetToken | undefined> {
    const [resetToken] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.token, token));
    return resetToken || undefined;
  }

  async markPasswordResetTokenAsUsed(token: string): Promise<void> {
    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(eq(passwordResetTokens.token, token));
  }

  async invalidatePasswordResetTokensForUser(userId: string): Promise<void> {
    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(and(eq(passwordResetTokens.userId, userId), eq(passwordResetTokens.used, false)));
  }

  async deleteExpiredPasswordResetTokens(): Promise<void> {
    await db.delete(passwordResetTokens).where(sql`${passwordResetTokens.expiresAt} < NOW()`);
  }

  // Security log retention
  async deleteOldSecurityLogs(olderThanDays = 90): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000);
    const result = await db
      .delete(securityLogs)
      .where(lt(securityLogs.createdAt, cutoff))
      .returning({ id: securityLogs.id });
    return result.length;
  }
}

export const securityRepository = new SecurityRepository();
