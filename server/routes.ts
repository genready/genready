import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertAnalysisReportSchema, insertContentConfigSchema, insertLayoutConfigSchema } from "@shared/schema";
import { startAnalysisWorker } from "./workers/analysisWorker";
import robotsUrlRouter from "./routes/robotsUrl";
import { aiService, AIProviderConfig } from "./services/ai";
import { setupAuth, authenticateToken, requireAdmin, type AuthenticatedRequest } from "./auth";
import { z } from "zod";

export async function registerRoutes(app: Express): Promise<Server> {
  // Setup authentication
  setupAuth(app);
  // Create analysis job endpoint
  app.post("/api/analyze", async (req, res) => {
    try {
      const validatedData = insertAnalysisReportSchema.parse(req.body);
      
      // Validate URL format
      try {
        new URL(validatedData.url);
      } catch {
        return res.status(400).json({ message: "Invalid URL format" });
      }

      // Create analysis report record
      const report = await storage.createAnalysisReport(validatedData);
      
      // Start background worker
      startAnalysisWorker(report.id);
      
      res.json({ jobId: report.id });
    } catch (error) {
      console.error("Error creating analysis job:", error);
      res.status(500).json({ message: "Failed to create analysis job" });
    }
  });

  // Get analysis report status and results
  app.get("/api/report/:jobId", async (req, res) => {
    try {
      const { jobId } = req.params;
      
      const report = await storage.getAnalysisReport(jobId);
      
      if (!report) {
        return res.status(404).json({ message: "Analysis report not found" });
      }
      
      res.json(report);
    } catch (error) {
      console.error("Error fetching analysis report:", error);
      res.status(500).json({ message: "Failed to fetch analysis report" });
    }
  });

  // Get extracted text for readability analysis
  app.get("/api/report/:jobId/extracted-text", async (req, res) => {
    try {
      const { jobId } = req.params;
      
      const report = await storage.getAnalysisReport(jobId);
      
      if (!report) {
        return res.status(404).json({ message: "Analysis report not found" });
      }
      
      if (!report.extractedText) {
        return res.status(404).json({ message: "Extracted text not available" });
      }
      
      // Return as plain text for easy viewing
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(report.extractedText);
    } catch (error) {
      console.error("Error fetching extracted text:", error);
      res.status(500).json({ message: "Failed to fetch extracted text" });
    }
  });

  // Update AI prompt positions for a report
  app.patch("/api/report/:jobId/positions", async (req, res) => {
    try {
      const { jobId } = req.params;
      const positions = req.body;
      
      const report = await storage.getAnalysisReport(jobId);
      
      if (!report) {
        return res.status(404).json({ message: "Analysis report not found" });
      }
      
      // Update the positions in the report
      await storage.updateAnalysisReport(jobId, {
        aiPromptPositions: positions
      });
      
      res.json({ message: "Positions updated successfully" });
    } catch (error) {
      console.error("Error updating AI prompt positions:", error);
      res.status(500).json({ message: "Failed to update positions" });
    }
  });

  // AI Provider Management Routes
  
  // Get available AI providers and their status
  app.get("/api/ai/providers", async (req, res) => {
    try {
      const providers = aiService.getAvailableProviders();
      const currentConfig = aiService.getProviderConfig();
      const currentProviderName = aiService.getCurrentProviderName();
      
      res.json({
        available: providers,
        current: currentConfig,
        currentProviderName,
        hasRealProvider: aiService.hasRealAIProvider()
      });
    } catch (error) {
      console.error("Error fetching AI providers:", error);
      res.status(500).json({ message: "Failed to fetch AI providers" });
    }
  });

  // Get available models for a specific AI provider
  app.get("/api/ai/models/:provider", async (req, res) => {
    try {
      const { provider } = req.params;
      
      let models: string[] = [];
      
      switch (provider) {
        case 'groq':
          // Import GroqProvider to access static method
          const { GroqProvider } = await import('./services/ai/providers/groq');
          models = GroqProvider.getAvailableModels();
          break;
        case 'openai':
          models = [
            'gpt-4o',
            'gpt-4o-mini',
            'gpt-4-turbo',
            'gpt-4',
            'gpt-3.5-turbo'
          ];
          break;
        case 'anthropic':
          models = [
            'claude-3-5-sonnet-20241022',
            'claude-3-5-haiku-20241022',
            'claude-3-opus-20240229',
            'claude-3-sonnet-20240229',
            'claude-3-haiku-20240307'
          ];
          break;
        case 'gemini':
          models = [
            'gemini-2.0-flash-exp',
            'gemini-1.5-pro',
            'gemini-1.5-flash',
            'gemini-1.0-pro'
          ];
          break;
        default:
          return res.status(400).json({ message: "Unknown provider" });
      }
      
      res.json({ provider, models });
    } catch (error) {
      console.error(`Error fetching models for ${req.params.provider}:`, error);
      res.status(500).json({ message: "Failed to fetch models" });
    }
  });

  // Set AI provider configuration (admin only)
  const providerConfigSchema = z.object({
    provider: z.enum(['openai', 'anthropic', 'gemini', 'groq', 'mock']),
    model: z.string().optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxTokens: z.number().min(1).max(4000).optional(),
    customPrompt: z.string().optional()
  });

  app.post("/api/ai/providers/config", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const config = providerConfigSchema.parse(req.body);
      
      aiService.setProviderConfig(config);
      
      res.json({ 
        message: "AI provider configuration updated successfully",
        config: aiService.getProviderConfig(),
        providerName: aiService.getCurrentProviderName()
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ 
          message: "Invalid configuration", 
          errors: error.errors 
        });
      }
      
      console.error("Error updating AI provider config:", error);
      res.status(500).json({ message: "Failed to update AI provider configuration" });
    }
  });

  // Test AI provider endpoint (useful for debugging)
  app.post("/api/ai/test", async (req, res) => {
    try {
      const { text } = req.body;
      
      if (!text || typeof text !== 'string') {
        return res.status(400).json({ message: "Text content is required" });
      }

      const result = await aiService.analyzeContent(text.substring(0, 1000)); // Limit test text
      
      res.json({
        provider: aiService.getCurrentProviderName(),
        result
      });
    } catch (error) {
      console.error("Error testing AI provider:", error);
      res.status(500).json({ 
        message: "AI provider test failed", 
        error: error instanceof Error ? error.message : "Unknown error",
        provider: aiService.getCurrentProviderName()
      });
    }
  });

  // Content Management Routes for Admin Panel
  
  // Get all content config or filter by page (admin only)
  app.get("/api/admin/content", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { page } = req.query;
      const pageFilter = typeof page === 'string' ? page : undefined;
      
      const contentConfigs = await storage.getContentConfig(pageFilter);
      res.json(contentConfigs);
    } catch (error) {
      console.error("Error fetching content config:", error);
      res.status(500).json({ message: "Failed to fetch content configuration" });
    }
  });

  // Create or update content config (admin only)
  app.post("/api/admin/content", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const config = insertContentConfigSchema.parse(req.body);
      
      const upsertedConfig = await storage.upsertContentConfig(config);
      
      res.json({
        message: "Content configuration updated successfully",
        config: upsertedConfig
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ 
          message: "Invalid content configuration", 
          errors: error.errors 
        });
      }
      
      console.error("Error updating content config:", error);
      res.status(500).json({ message: "Failed to update content configuration" });
    }
  });

  // Delete content config (admin only)
  app.delete("/api/admin/content/:id", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      
      await storage.deleteContentConfig(id);
      
      res.json({ message: "Content configuration deleted successfully" });
    } catch (error) {
      console.error("Error deleting content config:", error);
      res.status(500).json({ message: "Failed to delete content configuration" });
    }
  });

  // AI Prompts Management Routes (admin only)
  
  // Get all AI prompts
  app.get("/api/admin/prompts", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const prompts = await aiService.getAIPrompts();
      res.json(prompts);
    } catch (error) {
      console.error("Error fetching AI prompts:", error);
      res.status(500).json({ message: "Failed to fetch AI prompts" });
    }
  });

  // Create a new AI prompt
  app.post("/api/admin/prompts", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { name, description, prompt, isActive } = req.body;
      
      if (!name || !description || !prompt) {
        return res.status(400).json({ 
          message: "Name, description, and prompt are required" 
        });
      }

      const newPrompt = await aiService.createAIPrompt({
        name,
        description,
        prompt,
        isActive: isActive !== undefined ? isActive : "true"
      });

      res.json({
        message: "AI prompt created successfully",
        prompt: newPrompt
      });
    } catch (error) {
      console.error("Error creating AI prompt:", error);
      res.status(500).json({ message: "Failed to create AI prompt" });
    }
  });

  // Update an AI prompt
  app.put("/api/admin/prompts/:id", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const updates = req.body;
      
      const updatedPrompt = await aiService.updateAIPrompt(id, updates);
      
      res.json({
        message: "AI prompt updated successfully",
        prompt: updatedPrompt
      });
    } catch (error) {
      console.error("Error updating AI prompt:", error);
      res.status(500).json({ message: "Failed to update AI prompt" });
    }
  });

  // Delete an AI prompt
  app.delete("/api/admin/prompts/:id", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      
      await aiService.deleteAIPrompt(id);
      
      res.json({ message: "AI prompt deleted successfully" });
    } catch (error) {
      console.error("Error deleting AI prompt:", error);
      res.status(500).json({ message: "Failed to delete AI prompt" });
    }
  });

  // Layout Configuration Management Routes (admin only)
  
  // Get current layout configuration
  app.get("/api/admin/layout", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const layoutConfig = await storage.getLayoutConfig();
      
      if (!layoutConfig) {
        // Return default layout if no configuration exists
        const defaultLayout = {
          sections: [
            {
              id: 'header',
              name: 'Report Header',
              type: 'fixed' as const,
              description: 'URL input and analysis timestamp',
              position: 0
            },
            {
              id: 'scores',
              name: 'AI Readiness Scores',
              type: 'fixed' as const,
              description: 'Overall score and metric breakdown',
              position: 1
            },
            {
              id: 'screenshot',
              name: 'Website Screenshot',
              type: 'fixed' as const,
              description: 'Visual preview of the analyzed page',
              position: 2
            },
            {
              id: 'ai-view',
              name: 'AI Content View',
              type: 'fixed' as const,
              description: 'Markdown content extraction',
              position: 3
            },
            {
              id: 'analysis',
              name: 'Detailed Analysis',
              type: 'fixed' as const,
              description: 'Technical metrics and recommendations',
              position: 4
            }
          ],
          promptPositions: {}
        };
        return res.json(defaultLayout);
      }
      
      res.json(layoutConfig);
    } catch (error) {
      console.error("Error fetching layout configuration:", error);
      res.status(500).json({ message: "Failed to fetch layout configuration" });
    }
  });

  // Save layout configuration
  app.post("/api/admin/layout", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const config = insertLayoutConfigSchema.parse(req.body);
      
      const savedConfig = await storage.saveLayoutConfig(config);
      
      res.json({
        message: "Layout configuration saved successfully",
        config: savedConfig
      });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ 
          message: "Invalid layout configuration", 
          errors: error.errors 
        });
      }
      
      console.error("Error saving layout configuration:", error);
      res.status(500).json({ message: "Failed to save layout configuration" });
    }
  });

  // Get recent analysis reports for admin use
  app.get("/api/admin/recent-analyses", authenticateToken, requireAdmin, async (req, res) => {
    try {
      const reports = await storage.getRecentAnalysisReports(20); // Get last 20 reports
      
      // Return minimal info needed for selection
      const recentReports = reports
        .filter(report => report.extractedText) // Only reports with extracted content
        .map(report => ({
          id: report.id,
          url: report.url,
          createdAt: report.createdAt,
          status: report.status,
          title: 'Analysis Report'
        }));
      
      res.json(recentReports);
    } catch (error) {
      console.error("Error fetching recent analyses:", error);
      res.status(500).json({ message: "Failed to fetch recent analyses" });
    }
  });

  // Perform semantic analysis on content
  app.post("/api/analyze/semantic", async (req, res) => {
    try {
      const { content, jobId, promptName = "semantic_summary" } = req.body;
      
      let analysisContent = content;
      
      // If jobId is provided, fetch content from existing analysis
      if (jobId) {
        const report = await storage.getAnalysisReport(jobId);
        if (!report) {
          return res.status(404).json({ message: "Analysis report not found" });
        }
        if (!report.extractedText) {
          return res.status(400).json({ message: "No extracted content available for this analysis" });
        }
        analysisContent = report.extractedText;
      } else if (!content) {
        return res.status(400).json({ 
          message: "Either content or jobId is required for semantic analysis" 
        });
      }

      const result = await aiService.performSemanticAnalysis(analysisContent, promptName);
      
      res.json({
        analysis: result,
        promptUsed: promptName,
        sourceType: jobId ? "analyzed_url" : "raw_content",
        jobId: jobId || null
      });
    } catch (error) {
      console.error("Error performing semantic analysis:", error);
      res.status(500).json({ 
        message: error instanceof Error ? error.message : "Failed to perform semantic analysis" 
      });
    }
  });

  // Add robots.txt URL utility endpoint
  app.use("/api", robotsUrlRouter);

  const httpServer = createServer(app);
  return httpServer;
}
