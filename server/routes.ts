import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertAnalysisReportSchema } from "@shared/schema";
import { startAnalysisWorker } from "./workers/analysisWorker";
import robotsUrlRouter from "./routes/robotsUrl";

export async function registerRoutes(app: Express): Promise<Server> {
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

  // Add robots.txt URL utility endpoint
  app.use("/api", robotsUrlRouter);

  const httpServer = createServer(app);
  return httpServer;
}
