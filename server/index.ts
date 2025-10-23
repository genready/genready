import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import mongoSanitize from "express-mongo-sanitize";
import cookieParser from "cookie-parser";
import { CSRF } from "csrf-csrf";

const app = express();

// Enable trust proxy for Replit environment (required for rate limiting)
app.set('trust proxy', 1); // Trust first proxy (Replit's reverse proxy)

// Security: Helmet - Sets various HTTP headers for security
app.use(helmet({
  contentSecurityPolicy: process.env.NODE_ENV === 'production' ? undefined : false,
  crossOriginEmbedderPolicy: false
}));

// Security: Rate limiting to prevent brute force attacks
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // Limit each IP to 100 requests per windowMs
  message: 'Too many requests from this IP, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  // Validate that we're getting real IPs from the proxy
  validate: { trustProxy: false }
});

// Apply rate limiting to all requests
app.use(limiter);

// Stricter rate limiting for auth endpoints
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit each IP to 5 auth requests per windowMs
  message: 'Too many authentication attempts, please try again later.',
  skipSuccessfulRequests: true,
  validate: { trustProxy: false }
});

// Security: Sanitize user input to prevent NoSQL injection
app.use(mongoSanitize());

// CORS middleware for development
if (process.env.NODE_ENV === 'development') {
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    res.header('Access-Control-Allow-Credentials', 'true');
    
    if (req.method === 'OPTIONS') {
      res.sendStatus(200);
    } else {
      next();
    }
  });
}

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// Cookie parsing for authentication
app.use(cookieParser());

// CSRF Protection configuration
const csrfProtection = new CSRF({
  secret: process.env.CSRF_SECRET || Math.random().toString(36).substring(2) + Math.random().toString(36).substring(2),
  cookie: {
    name: '_csrf',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true
  },
  ignoredMethods: ["GET", "HEAD", "OPTIONS"],
  getTokenFromRequest: (req: Request) => {
    // Try to get token from multiple sources
    return req.headers['x-csrf-token'] as string || 
           (req.body && req.body._csrf) || 
           req.query._csrf as string;
  }
});

// CSRF token generation endpoint
app.get('/api/csrf-token', (req: Request, res: Response) => {
  const token = csrfProtection.generateToken(req, res);
  res.json({ csrfToken: token });
});

// Export CSRF middleware for use in specific routes
export const csrfMiddleware = (req: Request, res: Response, next: NextFunction) => {
  // Skip CSRF for GET requests and non-sensitive routes
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  
  // Skip for OAuth callbacks (handled by OAuth providers)
  if (req.path.startsWith('/auth/google/')) {
    return next();
  }
  
  try {
    const isValid = csrfProtection.verify(req, res);
    if (!isValid) {
      return res.status(403).json({ message: 'Invalid CSRF token' });
    }
    next();
  } catch (error) {
    console.error('CSRF verification error:', error);
    return res.status(403).json({ message: 'CSRF token verification failed' });
  }
};

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

async function initializeDatabase(): Promise<boolean> {
  try {
    // Test database connection first
    const { testDatabaseConnection } = await import("./db");
    const isConnected = await testDatabaseConnection();
    
    if (!isConnected) {
      console.warn("Database connection test failed, skipping database initialization");
      return false;
    }
    
    // Initialize default AI prompts
    const { storage } = await import("./storage");
    const semanticPrompt = await storage.getAIPrompt("semantic_summary");
    if (!semanticPrompt) {
      await storage.createAIPrompt({
        name: "semantic_summary",
        description: "Summarizes webpage content in one short, simple sentence",
        prompt: "Analyze the following webpage content and provide a single, short, simple sentence that summarizes what this content is about. Be concise and clear.\n\nContent:\n{{content}}\n\nSummary:",
        isActive: "true"
      });
      console.log("Created default semantic_summary prompt");
    }
    return true;
  } catch (error) {
    console.warn("Database initialization failed:", (error as Error).message);
    return false;
  }
}

(async () => {
  // Initialize database
  const dbInitialized = await initializeDatabase();
  if (!dbInitialized) {
    console.warn("Database initialization incomplete, but continuing...");
  }

  // Register routes
  let server;
  try {
    server = await registerRoutes(app);
    console.log("Routes registered successfully");
  } catch (error) {
    console.error("Error registering routes:", error);
    process.exit(1);
  }

  // Error handling middleware
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    console.error("Error:", err);
    res.status(status).json({ message });
  });

  // Setup Vite or static serving
  try {
    if (app.get("env") === "development") {
      await setupVite(app, server);
      console.log("Vite development server configured");
    } else {
      serveStatic(app);
      console.log("Static file serving configured");
    }
  } catch (error) {
    console.error("Error setting up frontend serving:", error);
    process.exit(1);
  }

  // Start the server
  const port = parseInt(process.env.PORT || '5000', 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, () => {
    log(`Server started successfully on port ${port}`);
  }).on('error', (err: any) => {
    console.error("Server failed to start:", err);
    process.exit(1);
  });
})();
