import { randomBytes } from "crypto";

export interface SecurityConfig {
  jwtSecret: string;
  csrfSecret: string;
  sessionSecret: string;
  isProduction: boolean;
  allowedOrigins: string[];
  cookieDomain?: string;
}

export function validateSecurityConfig(): SecurityConfig {
  const isProduction = process.env.NODE_ENV === 'production';
  const errors: string[] = [];
  const warnings: string[] = [];
  
  // JWT Secret validation
  let jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    jwtSecret = "generated-jwt-secret-" + randomBytes(16).toString('hex');
    if (isProduction) {
      warnings.push("JWT_SECRET not set, using generated secret (sessions will not persist across restarts)");
    } else {
      warnings.push("Using generated JWT secret for development");
    }
  } else if (jwtSecret.length < 32) {
    warnings.push("JWT_SECRET should be at least 32 characters for security");
  }
  
  // CSRF Secret validation
  let csrfSecret = process.env.CSRF_SECRET;
  if (!csrfSecret) {
    csrfSecret = "generated-csrf-secret-" + randomBytes(16).toString('hex');
    if (isProduction) {
      warnings.push("CSRF_SECRET not set, using generated secret");
    } else {
      warnings.push("Using generated CSRF secret for development");
    }
  }
  
  // Session Secret validation  
  let sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    sessionSecret = "generated-session-secret-" + randomBytes(16).toString('hex');
    if (isProduction) {
      warnings.push("SESSION_SECRET not set, using generated secret");
    } else {
      warnings.push("Using generated session secret for development");
    }
  }
  
  // CORS validation
  const allowedOrigins = process.env.ALLOWED_ORIGINS 
    ? process.env.ALLOWED_ORIGINS.split(',').map(origin => origin.trim())
    : isProduction 
      ? [] // No CORS in production by default (same-origin only)
      : ['http://localhost:5000', 'http://localhost:5173', 'http://localhost:3000'];
      
  if (isProduction && process.env.ALLOWED_ORIGINS) {
    // Validate origins are HTTPS in production
    const insecureOrigins = allowedOrigins.filter(origin => 
      !origin.startsWith('https://') && origin !== 'http://localhost'
    );
    if (insecureOrigins.length > 0) {
      warnings.push(`Insecure origins in ALLOWED_ORIGINS: ${insecureOrigins.join(', ')}`);
    }
  }
  
  // Cookie domain validation
  const cookieDomain = process.env.COOKIE_DOMAIN;
  if (isProduction && !cookieDomain) {
    warnings.push("Consider setting COOKIE_DOMAIN for production");
  }
  
  // Google OAuth validation
  const hasGoogleOAuth = process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET;
  if (!hasGoogleOAuth) {
    warnings.push("Google OAuth not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to enable");
  }
  
  // Print warnings
  warnings.forEach(warning => console.warn("⚠️ ", warning));
  
  // Handle errors
  if (errors.length > 0) {
    console.error("❌ Security configuration errors:");
    errors.forEach(error => console.error("  •", error));
    console.error("\nTo generate secure secrets, run:");
    console.error("  openssl rand -base64 32");
    throw new Error("Security configuration validation failed");
  }
  
  // Success message
  if (isProduction) {
    console.log("✅ Security configuration validated for production");
  } else {
    console.log("⚡ Security configuration set for development");
  }
  
  return {
    jwtSecret: jwtSecret!,
    csrfSecret: csrfSecret!,
    sessionSecret: sessionSecret!,
    isProduction,
    allowedOrigins,
    cookieDomain
  };
}

// Validate on import
export const securityConfig = validateSecurityConfig();