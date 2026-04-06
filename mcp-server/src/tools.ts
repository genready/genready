/**
 * Shared tool registration for both stdio and SSE transports.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { GenReadyClient, GenReadyApiError } from "./api-client.js";
import { formatReport, formatStatus, formatAsync } from "./formatter.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Sanitize error messages before returning to MCP clients.
 * Strips internal details (stack traces, DB errors) and returns a safe message.
 */
function sanitizeError(err: unknown): string {
  if (err instanceof GenReadyApiError) {
    // Known API errors are safe to show (they come from our API layer)
    if (err.code === "CREDITS_EXHAUSTED") return "API credit limit reached. Upgrade your plan for more credits.";
    if (err.status === 404) return "Report not found. Check the report ID and try again.";
    return `Error ${err.status}: ${err.message}`;
  }
  if (err instanceof Error) {
    if (err.message === "Request timed out") return err.message;
    return "Request failed. Please try again.";
  }
  return "An unexpected error occurred.";
}

function errorResult(message: string): CallToolResult {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

function textResult(text: string): CallToolResult {
  return {
    content: [{ type: "text", text }],
  };
}

export function registerTools(server: McpServer, client: GenReadyClient): void {
  // analyze_website
  server.tool(
    "analyze_website",
    "Analyze a website's readiness for AI search engines (ChatGPT, Perplexity, Google AI Overviews). Returns an AI readiness score with detailed breakdown and actionable recommendations. Use scope to run only content analysis or only crawlability checks — faster and cheaper than a full scan.",
    {
      url: z.string().url().describe("The full URL to analyze (must be a valid HTTP/HTTPS URL)"),
      scope: z
        .enum(["full", "content", "crawlability"])
        .default("full")
        .describe(
          "What to analyze. 'full' = everything (default). 'content' = content quality only. 'crawlability' = technical checks only.",
        ),
      wait: z
        .boolean()
        .default(true)
        .describe("Wait for analysis to complete before returning (default: true). Set false for async."),
    },
    async ({ url, scope, wait }) => {
      try {
        const data = await client.analyze(url, scope, wait);
        const inner = data?.data || data;

        // If we got a completed report back (status 200 with waitForCompletion)
        if (inner?.status === "completed" || inner?.scores) {
          return textResult(formatReport(data));
        }

        // Async response (202) — return reportId + status info
        return textResult(formatAsync(data));
      } catch (err) {
        return errorResult(sanitizeError(err));
      }
    },
  );

  // get_report
  server.tool(
    "get_report",
    "Retrieve a previously generated AI readiness report by its ID. Use this to check on an async analysis or re-read a past report.",
    {
      report_id: z.string().uuid().describe("The report UUID returned from analyze_website"),
    },
    async ({ report_id }) => {
      try {
        const data = await client.getReport(report_id);
        return textResult(formatReport(data));
      } catch (err) {
        return errorResult(sanitizeError(err));
      }
    },
  );

  // check_status
  server.tool(
    "check_status",
    "Check the progress of a running analysis. Returns completion percentage and step-by-step status.",
    {
      report_id: z.string().uuid().describe("The report UUID to check"),
    },
    async ({ report_id }) => {
      try {
        const data = await client.getStatus(report_id);
        return textResult(formatStatus(data));
      } catch (err) {
        return errorResult(sanitizeError(err));
      }
    },
  );

  // list_reports
  server.tool(
    "list_reports",
    "List your previously generated AI readiness reports. Returns summaries with report IDs, URLs, scores, and status.",
    {
      page: z.number().int().min(1).default(1).describe("Page number"),
      limit: z.number().int().min(1).max(100).default(20).describe("Results per page"),
      status: z.string().optional().describe("Filter by status: complete, processing, queued, failed"),
      url: z.string().optional().describe("Filter by URL (partial match)"),
    },
    async ({ page, limit, status, url }) => {
      try {
        const data = await client.listReports({ page, limit, status, url });
        const inner = data?.data || data;
        const reports = inner.reports || [];
        const pagination = inner.pagination || {};

        if (reports.length === 0) {
          return textResult("No reports found.");
        }

        const lines: string[] = [`## Your Reports (page ${pagination.page || page} of ${pagination.totalPages || "?"})`, ""];
        for (const r of reports) {
          const score = r.scores?.overall !== undefined ? ` — Score: ${Math.round(r.scores.overall)}/100` : "";
          const statusBadge = r.status === "complete" ? "✅" : r.status === "failed" ? "❌" : "⏳";
          lines.push(`- ${statusBadge} **${r.url || "unknown"}**${score}`);
          lines.push(`  ID: \`${r.id}\` | ${r.createdAt || ""}`);
        }
        lines.push("", `Total: ${pagination.total || reports.length} reports`);
        return textResult(lines.join("\n"));
      } catch (err) {
        return errorResult(sanitizeError(err));
      }
    },
  );

  // get_usage
  server.tool(
    "get_usage",
    "Check your current plan usage — reports used, API credits remaining, and billing period.",
    {},
    async () => {
      try {
        const data = await client.getUsage();
        const inner = data?.data || data;
        const lines: string[] = ["## Usage Summary", ""];
        lines.push(`**Plan:** ${inner.plan || "unknown"}`);
        if (inner.billingPeriod) {
          lines.push(`**Billing Period:** ${inner.billingPeriod.start?.split("T")[0]} to ${inner.billingPeriod.end?.split("T")[0]}`);
        }
        lines.push("");
        if (inner.reports) {
          const r = inner.reports;
          lines.push(`### Reports`);
          lines.push(`- Used: **${r.used}** / ${r.limit ?? "∞"}`);
          if (r.remaining !== null) lines.push(`- Remaining: **${r.remaining}**`);
        }
        if (inner.apiCredits) {
          const a = inner.apiCredits;
          lines.push("");
          lines.push(`### API Credits`);
          lines.push(`- Used: **${a.used}** / ${a.limit ?? "∞"}`);
          if (a.remaining !== null) lines.push(`- Remaining: **${a.remaining}**`);
        }
        return textResult(lines.join("\n"));
      } catch (err) {
        return errorResult(sanitizeError(err));
      }
    },
  );
}
