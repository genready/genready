import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import type { Express, Request, Response, NextFunction } from "express";
import { storage } from "./storage";
import type { User, RegisterUser, LoginUser } from "@shared/schema";
import { registerUserSchema, loginUserSchema, requestPasswordResetSchema, resetPasswordSchema } from "@shared/schema";
import { authLimiter, csrfMiddleware } from "./index";
import { verifyTurnstileToken } from "./turnstile";
import { randomBytes } from "crypto";
import { z } from "zod";

// Extend Request interface for TypeScript
export interface AuthenticatedRequest extends Omit<Request, 'user'> {
  user?: User;
}

// JWT secret configuration and validation
function getJWTSecret(): string {
  const secret = process.env.JWT_SECRET;
  
  if (!secret || secret === "your-strong-jwt-secret-change-in-production") {
    console.error("❌ CRITICAL SECURITY ERROR: JWT_SECRET environment variable is not set or uses default value!");
    console.error("Please set a strong, random JWT_SECRET in your environment variables.");
    console.error("Generate a secure secret with: openssl rand -base64 32");
    
    if (process.env.NODE_ENV === 'production') {
      throw new Error("JWT_SECRET must be set in production environment!");
    } else {
      const devSecret = "dev-only-secret-do-not-use-in-production-" + Math.random().toString(36);
      console.warn("⚠️  WARNING: Using weak JWT secret for development only. This MUST be changed for production!");
      return devSecret;
    }
  }
  
  // Validate secret strength
  if (secret.length < 32) {
    console.warn("⚠️  JWT_SECRET should be at least 32 characters long for security");
  }
  
  return secret;
}

const JWT_SECRET = getJWTSecret();

const isProduction = process.env.NODE_ENV === 'production';

export const AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? 'strict' as const : 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/',
};

export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? 'strict' as const : 'lax' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
  path: '/',
};

export const CLEAR_AUTH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? 'strict' as const : 'lax' as const,
  path: '/',
};

// Google OAuth configuration
if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
  console.warn("⚠️  Google OAuth not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET environment variables.");
}

export function setupAuth(app: Express) {
  // Initialize Passport
  app.use(passport.initialize());

  // Configure Google OAuth strategy
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    passport.use(new GoogleStrategy({
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: "/auth/google/callback"
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const googleId = profile.id;
        const email = profile.emails?.[0]?.value;
        const name = profile.displayName;
        const avatar = profile.photos?.[0]?.value;

        if (!email) {
          return done(new Error("No email found in Google profile"));
        }

        // Check if user already exists
        let user = await storage.getUserByGoogleId(googleId);
        
        if (!user) {
          // Check if user exists with same email (migration case)
          user = await storage.getUserByEmail(email);
          
          if (user) {
            // Update existing user with Google ID
            user = await storage.updateUser(user.id, { googleId });
          } else {
            // Create new user with default 'user' role
            // Admin roles should be assigned manually or through a proper admin interface
            user = await storage.createUser({
              googleId,
              email,
              name,
              avatar,
              role: 'user'
            });
          }
        }

        return done(null, user);
      } catch (error) {
        return done(error);
      }
    }));
  }

  // Auth routes
  app.get('/auth/google',
    passport.authenticate('google', { scope: ['profile', 'email'] })
  );

  app.get('/auth/google/callback',
    passport.authenticate('google', { session: false }),
    async (req: Request, res: Response) => {
      try {
        const user = req.user as User;
        
        // Create JWT token
        const token = jwt.sign(
          { userId: user.id, email: user.email, role: user.role },
          JWT_SECRET,
          { expiresIn: '7d' }
        );

        // Create session in database
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7); // 7 days
        
        await storage.createSession({
          userId: user.id,
          token,
          expiresAt
        });

        res.cookie('auth-token', token, AUTH_COOKIE_OPTIONS);

        // Redirect to admin if admin, otherwise to home
        const redirectUrl = user.role === 'admin' ? '/admin' : '/';
        res.redirect(redirectUrl);
      } catch (error) {
        console.error('Authentication error:', error);
        res.redirect('/?error=auth_failed');
      }
    }
  );

  // Logout route
  app.post('/auth/logout', csrfMiddleware, async (req: Request, res: Response) => {
    try {
      const token = req.cookies['auth-token'];
      
      if (token) {
        // Remove session from database
        await storage.deleteSession(token);
        
        // Clear cookie
        res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      }
      
      res.json({ message: 'Logged out successfully' });
    } catch (error) {
      console.error('Logout error:', error);
      res.status(500).json({ message: 'Logout failed' });
    }
  });

  // Username/password registration
  app.post('/api/auth/register', authLimiter, csrfMiddleware, async (req: Request, res: Response) => {
    try {
      // Skip Turnstile verification in development mode
      const shouldSkipTurnstile = process.env.NODE_ENV === 'development';
      
      if (!shouldSkipTurnstile) {
        // Verify Turnstile token in production
        const turnstileToken = req.body.turnstileToken;
        if (!turnstileToken) {
          return res.status(400).json({ message: 'CAPTCHA verification required' });
        }

        const isTurnstileValid = await verifyTurnstileToken(turnstileToken);
        if (!isTurnstileValid) {
          return res.status(400).json({ message: 'CAPTCHA verification failed. Please try again.' });
        }
      }

      const userData = registerUserSchema.parse(req.body);
      
      // Check if username or email already exists
      const existingUser = await storage.getUserByUsername(userData.username) || 
                           await storage.getUserByEmail(userData.email);
      
      if (existingUser) {
        return res.status(400).json({ 
          message: 'Username or email already exists' 
        });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(userData.password, 10);
      
      // Default role is 'user' - Admin roles should be assigned manually
      // This prevents security issues from accidental admin access
      const role = 'user';

      // Create user with username as display name
      const user = await storage.createUserWithPassword({
        username: userData.username,
        password: hashedPassword,
        email: userData.email,
        name: userData.username, // Use username as display name
        role
      });

      // Create JWT token
      const token = jwt.sign(
        { userId: user.id, email: user.email, role: user.role },
        JWT_SECRET,
        { expiresIn: '7d' }
      );

      // Create session
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);
      
      await storage.createSession({
        userId: user.id,
        token,
        expiresAt
      });

      // Transfer session reports to the new user if sessionId is provided
      const browserSessionId = req.headers['x-session-id'] as string | undefined;
      let transferredReports = 0;
      if (browserSessionId) {
        transferredReports = await storage.transferSessionReportsToUser(browserSessionId, user.id);
        if (transferredReports > 0) {
          console.log(`Transferred ${transferredReports} session reports to new user ${user.id}`);
        }
      }

      res.cookie('auth-token', token, AUTH_COOKIE_OPTIONS);

      // Return user without password
      const { password, ...userResponse } = user;
      res.json({ user: userResponse, message: 'Registration successful', transferredReports });

    } catch (error) {
      console.error('Registration error:', error);
      if (error instanceof z.ZodError) {
        const firstError = error.errors[0];
        return res.status(400).json({ message: firstError?.message || 'Validation failed' });
      }
      if (error instanceof Error && error.message.includes('validation')) {
        return res.status(400).json({ message: 'Validation failed' });
      }
      res.status(500).json({ message: 'Registration failed' });
    }
  });

  // Username/password login
  app.post('/api/auth/login', authLimiter, csrfMiddleware, async (req: Request, res: Response) => {
    try {
      const loginData = loginUserSchema.parse(req.body);
      
      // Find user first to check if they're admin
      const user = await storage.getUserByUsername(loginData.username);
      
      if (!user || !user.password) {
        return res.status(401).json({ message: 'Invalid username or password' });
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(loginData.password, user.password);
      
      if (!isValidPassword) {
        return res.status(401).json({ message: 'Invalid username or password' });
      }

      // Skip Turnstile verification for admin users or in development mode
      const shouldSkipTurnstile = user.role === 'admin' || process.env.NODE_ENV === 'development';
      
      if (!shouldSkipTurnstile) {
        // Verify Turnstile token for non-admin users in production
        const turnstileToken = req.body.turnstileToken;
        if (!turnstileToken) {
          return res.status(400).json({ message: 'CAPTCHA verification required' });
        }

        const isTurnstileValid = await verifyTurnstileToken(turnstileToken);
        if (!isTurnstileValid) {
          return res.status(400).json({ message: 'CAPTCHA verification failed. Please try again.' });
        }
      } else if (user.role === 'admin') {
        console.log(`Admin user ${user.username} logged in without Turnstile verification`);
      }

      // Create JWT token
      const token = jwt.sign(
        { userId: user.id, email: user.email, role: user.role },
        JWT_SECRET,
        { expiresIn: '7d' }
      );

      // Create session
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);
      
      await storage.createSession({
        userId: user.id,
        token,
        expiresAt
      });

      // Transfer session reports to the logged-in user if sessionId is provided
      const browserSessionId = req.headers['x-session-id'] as string | undefined;
      let transferredReports = 0;
      if (browserSessionId) {
        transferredReports = await storage.transferSessionReportsToUser(browserSessionId, user.id);
        if (transferredReports > 0) {
          console.log(`Transferred ${transferredReports} session reports to user ${user.id} on login`);
        }
      }

      res.cookie('auth-token', token, AUTH_COOKIE_OPTIONS);

      // Return user without password
      const { password, ...userResponse } = user;
      res.json({ user: userResponse, message: 'Login successful', transferredReports });

    } catch (error) {
      console.error('Login error:', error);
      if (error instanceof z.ZodError) {
        const firstError = error.errors[0];
        return res.status(400).json({ message: firstError?.message || 'Validation failed' });
      }
      res.status(500).json({ message: 'Login failed' });
    }
  });

  // Get current user route
  app.get('/api/auth/user', authenticateToken as any, async (req: any, res: Response) => {
    const user = req.user;
    // Return user without password, but include hasPassword flag
    const { password, ...userWithoutPassword } = user;
    res.json({
      ...userWithoutPassword,
      hasPassword: !!password
    });
  });

  // Request password reset
  app.post('/api/auth/request-reset', authLimiter, csrfMiddleware, async (req: Request, res: Response) => {
    try {
      const resetData = requestPasswordResetSchema.parse(req.body);

      // Verify Turnstile token
      const isTurnstileValid = await verifyTurnstileToken(resetData.turnstileToken);
      if (!isTurnstileValid) {
        return res.status(400).json({ message: 'CAPTCHA verification failed. Please try again.' });
      }

      // Find user by email
      const user = await storage.getUserByEmail(resetData.email);
      
      // Always return success to prevent email enumeration
      if (!user) {
        return res.json({ message: 'If an account with that email exists, a password reset link has been sent.' });
      }

      // Only send reset email for users with passwords (not OAuth-only users)
      if (!user.password) {
        return res.json({ message: 'If an account with that email exists, a password reset link has been sent.' });
      }

      // Generate reset token
      const resetToken = randomBytes(32).toString('hex');
      const expiresAt = new Date();
      expiresAt.setHours(expiresAt.getHours() + 1); // Token valid for 1 hour

      // Save reset token
      await storage.createPasswordResetToken({
        userId: user.id,
        token: resetToken,
        expiresAt
      });

      // In a production app, you would send an email here
      // For now, we'll just log it (in development) or return success
      console.log(`Password reset token for ${user.email}: ${resetToken}`);
      console.log(`Reset URL: ${process.env.REPLIT_DOMAINS || 'http://localhost:5000'}/reset-password?token=${resetToken}`);

      res.json({ message: 'If an account with that email exists, a password reset link has been sent.' });

    } catch (error) {
      console.error('Password reset request error:', error);
      res.status(500).json({ message: 'Failed to process password reset request' });
    }
  });

  // Reset password
  app.post('/api/auth/reset-password', authLimiter, csrfMiddleware, async (req: Request, res: Response) => {
    try {
      const resetData = resetPasswordSchema.parse(req.body);

      // Verify Turnstile token
      const isTurnstileValid = await verifyTurnstileToken(resetData.turnstileToken);
      if (!isTurnstileValid) {
        return res.status(400).json({ message: 'CAPTCHA verification failed. Please try again.' });
      }

      // Find reset token
      const resetToken = await storage.getPasswordResetToken(resetData.token);

      if (!resetToken) {
        return res.status(400).json({ message: 'Invalid or expired reset token' });
      }

      // Check if token is expired
      if (new Date() > resetToken.expiresAt) {
        return res.status(400).json({ message: 'Reset token has expired' });
      }

      // Check if token has been used
      if (resetToken.used === "true") {
        return res.status(400).json({ message: 'Reset token has already been used' });
      }

      // Hash new password
      const hashedPassword = await bcrypt.hash(resetData.password, 10);

      // Update user password
      await storage.updateUser(resetToken.userId, { password: hashedPassword });

      // Mark token as used
      await storage.markPasswordResetTokenAsUsed(resetData.token);

      // Invalidate all existing sessions for this user
      const user = await storage.getUser(resetToken.userId);
      if (user) {
        // This would require a new method to delete all sessions for a user
        // For now, we'll just mark the token as used
      }

      res.json({ message: 'Password reset successful. You can now log in with your new password.' });

    } catch (error) {
      console.error('Password reset error:', error);
      res.status(500).json({ message: 'Failed to reset password' });
    }
  });
}

// Middleware to authenticate JWT token
export async function authenticateToken(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const token = req.cookies['auth-token'];
    
    if (!token) {
      return res.status(401).json({ message: 'No authentication token provided' });
    }

    // Verify JWT
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string; email: string; role: string };
    
    // Check if session exists and is valid
    const session = await storage.getSession(token);
    if (!session) {
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.status(401).json({ message: 'Invalid session' });
    }

    // Check if session is expired
    if (new Date() > session.expiresAt) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.status(401).json({ message: 'Session expired' });
    }

    // Get user data
    const user = await storage.getUser(decoded.userId);
    if (!user) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return res.status(401).json({ message: 'User not found' });
    }

    req.user = user;
    next();
  } catch (error) {
    console.error('Token authentication error:', error);
    res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
    return res.status(401).json({ message: 'Invalid authentication token' });
  }
}

// Middleware for optional authentication - attaches user if token present, but allows anonymous access
export async function optionalAuthenticateToken(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const token = req.cookies['auth-token'];
    
    // No token - continue as anonymous user
    if (!token) {
      return next();
    }

    // Try to verify JWT
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string; email: string; role: string };
    
    // Check if session exists and is valid
    const session = await storage.getSession(token);
    if (!session) {
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return next(); // Continue without user
    }

    // Check if session is expired
    if (new Date() > session.expiresAt) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return next(); // Continue without user
    }

    // Get user data
    const user = await storage.getUser(decoded.userId);
    if (!user) {
      await storage.deleteSession(token);
      res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
      return next(); // Continue without user
    }

    // Attach user to request
    req.user = user;
    next();
  } catch (error) {
    // On any error, just continue without user (anonymous access)
    console.debug('Optional auth error (continuing as anonymous):', error);
    res.clearCookie('auth-token', CLEAR_AUTH_COOKIE_OPTIONS);
    next();
  }
}

// Middleware to check if user is admin
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }
  
  if (req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  
  next();
}

// Middleware to check if user has CMS access (admin or editor)
export function requireCmsAccess(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: 'Authentication required' });
  }
  
  if (req.user.role !== 'admin' && req.user.role !== 'editor') {
    return res.status(403).json({ message: 'CMS access required. You need admin or editor privileges.' });
  }
  
  next();
}

// Clean up expired sessions and password reset tokens periodically
setInterval(async () => {
  try {
    await storage.deleteExpiredSessions();
    await storage.deleteExpiredPasswordResetTokens();
  } catch (error) {
    console.error('Error cleaning up expired sessions/tokens:', error);
  }
}, 60 * 60 * 1000); // Run every hour