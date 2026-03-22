/**
 * MCP SSE transport mounted on the main Express app at /mcp.
 *
 * Endpoints:
 *   GET  /mcp/sse      — SSE connection
 *   POST /mcp/messages  — message submission (with ?sessionId=xxx)
 */
import { Router, Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";
import { validateApiKey } from "./services/apiKeyService";

const mcpRouter = Router();

// Store active transports by session ID, along with their validated API key
const transports = new Map<string, { transport: SSEServerTransport; apiKey: string }>();

// Track active SSE connections per API key to prevent resource exhaustion
const sseConnectionsPerKey = new Map<string, number>();
const MAX_SSE_CONNECTIONS_PER_KEY = 5;

/**
 * Extract API key from request: query param or Authorization header.
 */
function extractApiKey(req: Request): string | null {
  // Query param: ?apiKey=gr_live_xxx
  const qk = req.query.apiKey;
  if (typeof qk === "string" && qk.length > 0) return qk;

  // Authorization: Bearer gr_live_xxx
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice(7);

  return null;
}

/**
 * Create an MCP server instance with GenReady tools.
 * Uses localhost to call the REST API (same process).
 */
function createMcpServerForConnection(apiKey: string): McpServer {
  // Lazy-import to avoid circular deps — tools.ts is in the mcp-server package
  // but we inline the same logic here since we can't import from the separate package at runtime.
  // Instead, we dynamically create tools using the same pattern.
  const server = new McpServer({
    name: "genready",
    version: "1.0.0",
  });

  const baseUrl = process.env.MCP_API_URL || "http://localhost:5000/api/v1";

  // We re-implement a minimal client inline to avoid cross-package imports
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };

  async function apiRequest(method: string, path: string, body?: unknown, timeoutMs = 10_000): Promise<any> {
    const url = `${baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let msg = `API error ${res.status}`;
        try { const j = JSON.parse(text); msg = j.error?.message || j.message || msg; } catch {}
        throw new Error(msg);
      }
      return await res.json();
    } catch (err: any) {
      if (err.name === "AbortError") throw new Error("Request timed out");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Minimal formatter inline — matches our API v1 envelope: { data: { scores, recommendations, ... } }
  function verdictIcon(v: string | undefined): string {
    switch (v?.toLowerCase()) {
      case "pass": case "good": case "optimal": return "✅";
      case "warn": case "warning": return "⚠️";
      case "fail": case "error": case "critical": return "❌";
      default: return "•";
    }
  }

  function formatReport(apiResponse: any): string {
    const report = apiResponse?.data || apiResponse;
    let domain = "unknown";
    try { domain = new URL(report.url || "").hostname; } catch {}

    const lines: string[] = [`## AI Readiness Report: ${domain}`, ""];
    const scores = report.scores || {};
    const details = scores.details || {};

    if (scores.overall !== undefined) lines.push(`**Overall Score: ${Math.round(scores.overall)}/100**`, "");

    if (scores.content !== undefined) {
      lines.push(`### Content: ${Math.round(scores.content)}/100`);
      for (const [key, detail] of Object.entries(details)) {
        if (["entity_ratio","fluff_penalty","outbound_citations","semantic_cohesion","author_bonus","heading_cleanliness","table_list_density","json_ld_schema","metadata_freshness","originality","tone_alignment"].includes(key)) {
          const d = detail as any;
          const displayName = d.name || key;
          const value = d.wordCount ?? d.externalLinks ?? d.authorName ?? d.ttr ?? d.dominantTone ?? d.publishedDate ?? "";
          lines.push(`- ${displayName}: ${value} (${d.score ?? ""}${d.score !== undefined ? "/10" : ""}) ${verdictIcon(d.verdict)}`);
        }
      }
      lines.push("");
    }

    if (scores.crawlability !== undefined) {
      lines.push(`### Crawlability: ${Math.round(scores.crawlability)}/100`);
      for (const [key, detail] of Object.entries(details)) {
        if (["https","robots_txt","waf_detection","ttfb","xml_sitemap","ai_meta_directives","html_size","paywall","llm_txt","alt_text","internal_links"].includes(key)) {
          const d = detail as any;
          const displayName = d.name || key;
          const value = d.ms ? `${d.ms}ms` : d.bytes ? `${Math.round(d.bytes/1024)}KB` : d.blockedBots?.length ? `blocked: ${d.blockedBots.join(", ")}` : "";
          lines.push(`- ${displayName}: ${value} (${d.score ?? ""}) ${verdictIcon(d.verdict)}`);
        }
      }
      lines.push("");
    }

    const recs = report.recommendations;
    if (recs && Array.isArray(recs) && recs.length > 0) {
      lines.push("### Top Recommendations:");
      recs.slice(0, 10).forEach((r: any, i: number) => {
        lines.push(`${i + 1}. **${r.title || ""}**${r.description ? ` — ${r.description}` : ""}`);
      });
      lines.push("");
    }

    if (lines.length <= 3) {
      lines.push("```json", JSON.stringify(report, null, 2).slice(0, 3000), "```");
    }
    return lines.join("\n");
  }

  // Register tools
  server.tool(
    "analyze_website",
    "Analyze a website's readiness for AI search engines (ChatGPT, Perplexity, Google AI Overviews). Returns an AI readiness score with detailed breakdown and actionable recommendations.",
    {
      url: z.string().describe("The full URL to analyze"),
      scope: z.enum(["full", "content", "crawlability"]).default("full").describe("What to analyze"),
      wait: z.boolean().default(true).describe("Wait for analysis to complete"),
    },
    async ({ url, scope, wait }: { url: string; scope: string; wait: boolean }) => {
      try {
        const data = await apiRequest("POST", "/analyze", { url, scope, options: { waitForCompletion: wait } }, wait ? 130_000 : 10_000);
        const inner = data?.data || data;
        if (inner?.status === "completed" || inner?.scores) {
          return { content: [{ type: "text" as const, text: formatReport(data) }] };
        }
        return { content: [{ type: "text" as const, text: `## Analysis Started\n\n**Report ID:** ${inner?.reportId || inner?.id || "unknown"}\n**Scope:** ${inner?.scope || "full"}\n**Status:** ${inner?.status || "queued"}\n\nUse \`check_status\` to monitor progress.` }] };
      } catch (err: any) {
        return { content: [{ type: "text" as const, text: `Error: ${err.message}` }], isError: true };
      }
    },
  );

  server.tool(
    "get_report",
    "Retrieve a previously generated AI readiness report by its ID.",
    { report_id: z.string().describe("The report ID") },
    async ({ report_id }: { report_id: string }) => {
      try {
        const data = await apiRequest("GET", `/reports/${report_id}`);
        return { content: [{ type: "text" as const, text: formatReport(data) }] };
      } catch (err: any) {
        return { content: [{ type: "text" as const, text: `Error: ${err.message}` }], isError: true };
      }
    },
  );

  server.tool(
    "check_status",
    "Check the progress of a running analysis.",
    { report_id: z.string().describe("The report ID to check") },
    async ({ report_id }: { report_id: string }) => {
      try {
        const data = await apiRequest("GET", `/reports/${report_id}/status`);
        const status = data.status || "unknown";
        const progress = data.progress ?? data.percentComplete;
        let text = `## Analysis Status\n\n**Status:** ${status}`;
        if (progress !== undefined) text += `\n**Progress:** ${Math.round(progress)}%`;
        if (data.reportId) text += `\n**Report ID:** ${data.reportId}`;
        return { content: [{ type: "text" as const, text }] };
      } catch (err: any) {
        return { content: [{ type: "text" as const, text: `Error: ${err.message}` }], isError: true };
      }
    },
  );

  return server;
}

// GET /mcp/sse — establish SSE connection
mcpRouter.get("/sse", async (req: Request, res: Response) => {
  const apiKey = extractApiKey(req);
  if (!apiKey) {
    res.status(401).json({ error: { message: "API key required. Pass via ?apiKey= or Authorization header." } });
    return;
  }

  const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.socket.remoteAddress || "";
  const validated = await validateApiKey(apiKey, ip);
  if (!validated) {
    res.status(401).json({ error: { message: "Invalid or revoked API key." } });
    return;
  }

  // Enforce per-key SSE connection limit
  const currentConnections = sseConnectionsPerKey.get(apiKey) ?? 0;
  if (currentConnections >= MAX_SSE_CONNECTIONS_PER_KEY) {
    res.status(429).json({ error: { message: "Too many concurrent SSE connections for this API key. Limit: " + MAX_SSE_CONNECTIONS_PER_KEY } });
    return;
  }

  // Increment connection count
  sseConnectionsPerKey.set(apiKey, currentConnections + 1);

  // apiKey is guaranteed non-null here (guarded above), but TS can't narrow inside closures
  const validatedApiKey: string = apiKey!;
  const mcpServer = createMcpServerForConnection(validatedApiKey);
  const transport = new SSEServerTransport("/mcp/messages", res);

  transports.set(transport.sessionId, { transport, apiKey: validatedApiKey });

  // Ensure we only decrement once per connection
  let cleaned = false;
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    transports.delete(transport.sessionId);
    const count = sseConnectionsPerKey.get(validatedApiKey) ?? 1;
    if (count <= 1) {
      sseConnectionsPerKey.delete(validatedApiKey);
    } else {
      sseConnectionsPerKey.set(validatedApiKey, count - 1);
    }
  }

  // Clean up on all close paths
  transport.onclose = cleanup;
  res.on("close", cleanup);
  res.on("error", cleanup);
  req.on("close", cleanup);

  await mcpServer.connect(transport);
});

// POST /mcp/messages — receive messages from client
mcpRouter.post("/messages", async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  if (!sessionId) {
    res.status(400).json({ error: { message: "Missing sessionId query parameter." } });
    return;
  }

  const entry = transports.get(sessionId);
  if (!entry) {
    res.status(404).json({ error: { message: "Session not found. The SSE connection may have been closed." } });
    return;
  }

  // Authenticate: the caller must present the same API key used to open the SSE session.
  const callerKey = extractApiKey(req);
  if (!callerKey || callerKey !== entry.apiKey) {
    res.status(401).json({ error: { message: "API key required and must match the SSE session." } });
    return;
  }

  // Pass req.body as parsedBody since express.json() already consumed the raw stream
  // @ts-expect-error — SDK types resolve without parsedBody param under bundler moduleResolution, but runtime accepts it
  await entry.transport.handlePostMessage(req, res, req.body);
});

export default mcpRouter;
