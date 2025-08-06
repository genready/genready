import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";

const app = express();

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

async function initializeDatabase() {
  try {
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
    console.error("Error initializing database:", error);
    return false;
  }
}

(async () => {
  // Initialize database with retry logic
  let dbInitialized = false;
  let attempts = 0;
  const maxAttempts = 3;
  
  while (!dbInitialized && attempts < maxAttempts) {
    attempts++;
    console.log(`Attempting database initialization (attempt ${attempts}/${maxAttempts})`);
    dbInitialized = await initializeDatabase();
    if (!dbInitialized && attempts < maxAttempts) {
      console.log("Database initialization failed, retrying in 2 seconds...");
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
  
  if (!dbInitialized) {
    console.warn("Could not initialize database, continuing without database setup");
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
