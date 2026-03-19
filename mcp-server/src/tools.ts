/**
 * Shared tool registration for both stdio and SSE transports.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { GenReadyClient, GenReadyApiError } from "./api-client.js";
import { formatReport, formatStatus, formatAsync } from "./formatter.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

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
      url: z.string().describe("The full URL to analyze (e.g., https://example.com/page)"),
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
        if (err instanceof GenReadyApiError) {
          return errorResult(`Error ${err.status}: ${err.message}`);
        }
        return errorResult(`Unexpected error: ${(err as Error).message}`);
      }
    },
  );

  // get_report
  server.tool(
    "get_report",
    "Retrieve a previously generated AI readiness report by its ID. Use this to check on an async analysis or re-read a past report.",
    {
      report_id: z.string().describe("The report ID returned from analyze_website"),
    },
    async ({ report_id }) => {
      try {
        const data = await client.getReport(report_id);
        return textResult(formatReport(data));
      } catch (err) {
        if (err instanceof GenReadyApiError) {
          return errorResult(`Error ${err.status}: ${err.message}`);
        }
        return errorResult(`Unexpected error: ${(err as Error).message}`);
      }
    },
  );

  // check_status
  server.tool(
    "check_status",
    "Check the progress of a running analysis. Returns completion percentage and step-by-step status.",
    {
      report_id: z.string().describe("The report ID to check"),
    },
    async ({ report_id }) => {
      try {
        const data = await client.getStatus(report_id);
        return textResult(formatStatus(data));
      } catch (err) {
        if (err instanceof GenReadyApiError) {
          return errorResult(`Error ${err.status}: ${err.message}`);
        }
        return errorResult(`Unexpected error: ${(err as Error).message}`);
      }
    },
  );
}
