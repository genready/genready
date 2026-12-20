import { sql } from 'drizzle-orm';
import {
  pgTable,
  text,
  varchar,
  uuid,
  timestamp,
  index,
  boolean,
  integer,
} from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';
import { z } from 'zod';

// User schema supporting both username/password and Google OAuth authentication
export const users = pgTable(
  'users',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    username: varchar('username', { length: 30 }).unique(), // For username/password auth
    password: text('password'), // Hashed password for username/password auth
    googleId: varchar('google_id', { length: 30 }).unique(), // For Google OAuth
    email: varchar('email', { length: 255 }).notNull().unique(),
    name: varchar('name', { length: 255 }).notNull(),
    avatar: text('avatar'),
    role: varchar('role', { length: 20 }).notNull().default('user'), // user, admin
    plan: varchar('plan', { length: 20 }).notNull().default('free'), // free, pro, agency, internal
    // White-label PDF branding (Agency plan). brandName defaults to the
    // account name at render time when unset; brandLogo is an uploaded image URL.
    brandName: varchar('brand_name', { length: 120 }),
    brandLogo: text('brand_logo'),
    // Accent colour for the cover rule and score ring on white-label PDFs.
    // Always a six-digit hex ("#1d4ed8") or unset; validated in
    // server/routes/profile.ts before it ever reaches this column.
    brandColor: varchar('brand_color', { length: 9 }),
    monthlyScanLimit: integer('monthly_scan_limit').default(10),
    trialApiCredits: integer('trial_api_credits').notNull().default(10),
    lastShareRewardAt: timestamp('last_share_reward_at', { withTimezone: true }),
    /** 'wordpress' when the WordPress plugin created the account, else null. */
    createdVia: varchar('created_via', { length: 32 }),
    /** When the owner of a plugin-made account set a password or signed in with Google. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    /** When the person ticked the marketing box. Null means no consent. */
    marketingConsentAt: timestamp('marketing_consent_at', { withTimezone: true }),
    /** The exact text shown next to the box at that moment (MARKETING_CONSENT_TEXT). */
    marketingConsentText: varchar('marketing_consent_text', { length: 200 }),
    /** Regression alert emails; on by default, off by the one-click link. */
    regressionEmails: boolean('regression_emails').notNull().default(true),
    /** The sites the user chose to keep active when the plan limit drops. Null means no pick. */
    sitePick: uuid('site_pick').array(),
    /** End of the first trial of the account. Kept after the trial: not null means the trial is used. */
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    // The 30-day cleanup job reads only unclaimed plugin accounts.
    index('idx_users_unclaimed_wordpress')
      .on(table.createdAt)
      .where(sql`created_via = 'wordpress' AND claimed_at IS NULL`),
  ],
);

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
  googleId: true,
  email: true,
  name: true,
  avatar: true,
  role: true,
});

// Schema for username/password registration with strong password requirements
export const registerUserSchema = z.object({
  username: z
    .string()
    .min(3, 'Username must be at least 3 characters')
    .max(30, 'Username cannot exceed 30 characters')
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Username can only contain letters, numbers, hyphens and underscores',
    ),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character')
    .refine((password) => {
      // Check for common weak passwords
      const commonWeakPasswords = ['password', '12345678', 'qwerty', 'abc123', 'password123'];
      return !commonWeakPasswords.some((weak) => password.toLowerCase().includes(weak));
    }, 'Password is too common. Please choose a stronger password'),
  email: z
    .string()
    .email('Invalid email address')
    .toLowerCase()
    .max(255, 'Email cannot exceed 255 characters'),
  role: z.string().optional(),
  turnstileToken: z.string().optional(), // Optional CAPTCHA token - required in production for non-admin users
});

// Usernames are case-insensitive: always stored and looked up in this form,
// so the plain unique index on users.username also rejects case variants.
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

// Schema for login. `username` holds either a username or an email: usernames
// can't contain "@", so an "@" means email. Both are stored lowercase, so the
// same normalization serves either.
export const loginUserSchema = z.object({
  username: z.string().min(1, 'Email or username is required').transform(normalizeUsername),
  password: z.string().min(1, 'Password is required'),
  turnstileToken: z.string().optional(), // Optional CAPTCHA token - required in production for non-admin users
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type RegisterUser = z.infer<typeof registerUserSchema>;
export type LoginUser = z.infer<typeof loginUserSchema>;
export type User = typeof users.$inferSelect;

// Sessions table for authentication
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_sessions_expires_at').on(table.expiresAt),
    index('idx_sessions_user_id').on(table.userId),
  ],
);

export const insertSessionSchema = createInsertSchema(sessions).pick({
  userId: true,
  token: true,
  expiresAt: true,
});

export type InsertSession = z.infer<typeof insertSessionSchema>;
export type Session = typeof sessions.$inferSelect;

// Password reset tokens schema
export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    used: boolean('used').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
  },
  (table) => [
    index('idx_password_reset_tokens_expires_at').on(table.expiresAt),
    index('idx_password_reset_tokens_user_id').on(table.userId),
  ],
);

export const insertPasswordResetTokenSchema = createInsertSchema(passwordResetTokens).pick({
  userId: true,
  token: true,
  expiresAt: true,
});

export const requestPasswordResetSchema = z.object({
  email: z.string().email('Invalid email address'),
  turnstileToken: z.string().min(1, 'CAPTCHA verification required'),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Reset token is required'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password cannot exceed 128 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
  turnstileToken: z.string().min(1, 'CAPTCHA verification required'),
});

export type InsertPasswordResetToken = z.infer<typeof insertPasswordResetTokenSchema>;
export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type RequestPasswordReset = z.infer<typeof requestPasswordResetSchema>;
export type ResetPassword = z.infer<typeof resetPasswordSchema>;

// ── Scan Credits ──────────────────────────────────────────────────────────────

export const scanCredits = pgTable(
  'scan_credits',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amount: integer('amount').notNull(),
    source: text('source').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`NOW()`),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_scan_credits_user_id').on(table.userId),
    index('idx_scan_credits_expires').on(table.expiresAt),
  ],
);

export type ScanCredit = typeof scanCredits.$inferSelect;
export type InsertScanCredit = typeof scanCredits.$inferInsert;

// ── Anonymous Scans ───────────────────────────────────────────────────────────

export const anonymousScans = pgTable('anonymous_scans', {
  id: uuid('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  fingerprintHash: text('fingerprint_hash').unique().notNull(),
  scanCount: integer('scan_count').notNull().default(0),
  lastScanAt: timestamp('last_scan_at', { withTimezone: true })
    .notNull()
    .default(sql`NOW()`),
});

export type AnonymousScan = typeof anonymousScans.$inferSelect;
