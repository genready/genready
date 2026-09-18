/**
 * The GenReady MCP tool set. One registration, served by the hosted endpoint
 * (Streamable HTTP and legacy SSE). The published stdio package proxies to the
 * hosted endpoint rather than re-implementing these, so there is exactly one
 * copy of every tool definition.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { toolErrorMessage, type ApiRequest } from './apiClient';
import {
  domainsStructuredContent,
  fixPlanStructuredContent,
  formatAsync,
  formatDomains,
  formatFixPlan,
  formatReport,
  formatReportList,
  formatStatus,
  formatUsage,
  reportStructuredContent,
} from './format';

export const GENREADY_TOOL_NAMES = [
  'analyze_website',
  'get_report',
  'check_status',
  'list_reports',
  'get_usage',
  'list_domains',
  'get_fix_plan',
] as const;

/**
 * How long analyze_website waits for a scan before handing back the report ID.
 *
 * Every request on this server is cut off at 30s by the global request timeout
 * (server/middleware/requestLimits.ts), including the REST API's own sync-wait
 * mode, which would otherwise answer a slow scan with a 408 and no report ID.
 * So the tool starts the scan in async mode and polls, staying under the limit.
 */
export interface ScanWaitOptions {
  budgetMs: number;
  pollIntervalMs: number;
  sleep: (ms: number) => Promise<void>;
}

const DEFAULT_SCAN_WAIT: ScanWaitOptions = {
  budgetMs: 24_000,
  pollIntervalMs: 3_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

type ScanOutcome = 'completed' | 'failed' | 'running';

/** Poll a scan's status until it finishes or the budget runs out. Never throws. */
async function waitForScan(
  api: ApiRequest,
  reportId: string,
  wait: ScanWaitOptions,
): Promise<ScanOutcome> {
  const deadline = Date.now() + wait.budgetMs;
  while (Date.now() < deadline) {
    await wait.sleep(wait.pollIntervalMs);
    try {
      const status = ((await api('GET', `/reports/${reportId}/status`)) as any)?.data?.status;
      if (status === 'completed') return 'completed';
      if (status === 'failed') return 'failed';
    } catch {
      return 'running'; // keep the report ID rather than surfacing a poll error
    }
  }
  return 'running';
}

// Structured output shapes. passthrough() keeps them additive-safe: the API
// can add fields without failing SDK output validation.
const checklistItemSchema = z
  .object({
    severity: z.string(),
    category: z.string(),
    metric: z.string(),
    problem: z.string(),
    fix: z.string(),
  })
  .passthrough();

const reportOutputShape = {
  reportId: z.string().optional(),
  url: z.string().optional(),
  status: z.string().optional(),
  scope: z.string().optional(),
  scores: z
    .object({
      overall: z.number().optional(),
      content: z.number().optional(),
      crawlability: z.number().optional(),
    })
    .optional(),
  fixChecklist: z.array(checklistItemSchema).nullable().optional(),
  locked: z.array(z.string()).optional(),
};

const fixPlanOutputShape = {
  domainId: z.string().optional(),
  siteAnalysisId: z.string().optional(),
  generatedAt: z.string().optional(),
  actions: z.array(
    z
      .object({
        id: z.string(),
        source: z.string(),
        title: z.string(),
        metric: z.string(),
        severity: z.string(),
        impactTier: z.string(),
        category: z.string(),
        affectedPageCount: z.number(),
        confidence: z.string(),
        problem: z.string(),
        fix: z.string(),
        verifyUrls: z.array(z.string()),
      })
      .passthrough(),
  ),
};

const domainsOutputShape = {
  domains: z.array(
    z
      .object({
        id: z.string(),
        hostname: z.string(),
        displayName: z.string().nullable(),
        verificationStatus: z.string(),
      })
      .passthrough(),
  ),
};

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function text(value: string) {
  return [{ type: 'text' as const, text: value }];
}

function errorResult(message: string) {
  return { content: text(message), isError: true };
}

export function registerGenReadyTools(
  server: McpServer,
  api: ApiRequest,
  scanWait: ScanWaitOptions = DEFAULT_SCAN_WAIT,
): void {
  server.registerTool(
    'analyze_website',
    {
      title: 'Scan a page for AI readiness',
      description:
        "Scan one URL for readiness to be cited by AI search engines (ChatGPT, Perplexity, Google AI Overviews) and used by AI agents. Returns scores and the fix checklist: prioritized problems with concrete fixes. Uses one API credit per call, so re-scan only after deploying a change. scope='content' or 'crawlability' runs a narrower, faster scan.",
      inputSchema: {
        url: z.string().url().describe('Full http(s) URL of the page to scan'),
        scope: z
          .enum(['full', 'content', 'crawlability'])
          .default('full')
          .describe(
            "'full' (default), 'content' (content quality only) or 'crawlability' (technical checks only)",
          ),
        wait: z
          .boolean()
          .default(true)
          .describe(
            'Wait up to about 25s for the result (default). Slower scans, or false, return a report ID to poll with check_status.',
          ),
      },
      outputSchema: reportOutputShape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ url, scope, wait }) => {
      let started: unknown;
      try {
        started = await api('POST', '/analyze', {
          url,
          scope,
          options: { waitForCompletion: false },
        });
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }

      const pending = reportStructuredContent(started);
      const asyncResult = () => ({
        content: text(formatAsync(started)),
        structuredContent: { ...pending },
      });
      if (!wait || !pending.reportId) return asyncResult();

      const outcome = await waitForScan(api, pending.reportId, scanWait);
      if (outcome === 'running') return asyncResult();
      if (outcome === 'failed') {
        return errorResult(
          `The scan of ${url} failed (report ID ${pending.reportId}). Check that the page is publicly reachable over http(s), then retry once. Each attempt uses a credit.`,
        );
      }

      try {
        const report = await api('GET', `/reports/${pending.reportId}`);
        return {
          content: text(formatReport(report)),
          structuredContent: { ...reportStructuredContent(report) },
        };
      } catch {
        return asyncResult(); // the scan finished; get_report with this ID can fetch it
      }
    },
  );

  server.registerTool(
    'get_report',
    {
      title: 'Read a page report',
      description:
        'Read a previously generated report by ID, including its fix checklist. Free: does not use a credit.',
      inputSchema: {
        report_id: z.string().uuid().describe('Report ID from analyze_website or list_reports'),
      },
      outputSchema: reportOutputShape,
      annotations: READ_ONLY,
    },
    async ({ report_id }) => {
      try {
        const data = await api('GET', `/reports/${report_id}`);
        return {
          content: text(formatReport(data)),
          structuredContent: { ...reportStructuredContent(data) },
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'check_status',
    {
      title: 'Check scan progress',
      description: 'Check the progress of a running scan started with wait=false.',
      inputSchema: { report_id: z.string().uuid().describe('Report ID to check') },
      annotations: READ_ONLY,
    },
    async ({ report_id }) => {
      try {
        const data = await api('GET', `/reports/${report_id}/status`);
        return { content: text(formatStatus(data)) };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'list_reports',
    {
      title: 'List reports',
      description:
        'List reports this account has generated, newest first, with IDs, URLs, scores and status.',
      inputSchema: {
        page: z.number().int().min(1).default(1).describe('Page number'),
        limit: z.number().int().min(1).max(100).default(20).describe('Results per page'),
        status: z
          .string()
          .optional()
          .describe('Filter by status: complete, processing, queued, failed'),
        url: z.string().optional().describe('Filter by URL (partial match)'),
      },
      annotations: READ_ONLY,
    },
    async ({ page, limit, status, url }) => {
      try {
        const params = new URLSearchParams({ page: String(page), limit: String(limit) });
        if (status) params.set('status', status);
        if (url) params.set('url', url);
        const data = await api('GET', `/reports?${params.toString()}`);
        return { content: text(formatReportList(data, page)) };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'get_usage',
    {
      title: 'Check plan usage',
      description:
        'Check the plan, API credits used and remaining, and the billing period. Call before a batch of scans.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const data = await api('GET', '/usage');
        return { content: text(formatUsage(data)) };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'list_domains',
    {
      title: 'List monitored domains',
      description:
        "List the account's monitored domains and their IDs, for use with get_fix_plan. Requires an API key with the domain:read scope.",
      inputSchema: {},
      outputSchema: domainsOutputShape,
      annotations: READ_ONLY,
    },
    async () => {
      try {
        const data = await api('GET', '/domains');
        return {
          content: text(formatDomains(data)),
          structuredContent: { ...domainsStructuredContent(data) },
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'get_fix_plan',
    {
      title: 'Read a site-wide fix plan',
      description:
        "Read the ranked, site-wide fix plan from a domain's latest site analysis: each action says how many pages it affects, how to fix it, and which URLs to verify on. Pass exactly one of domain_id (latest run) or site_analysis_id (a specific run). Free: does not use a credit. Requires the domain:read scope.",
      inputSchema: {
        domain_id: z
          .string()
          .uuid()
          .optional()
          .describe('Domain ID from list_domains; reads its latest completed run'),
        site_analysis_id: z.string().uuid().optional().describe('A specific site analysis run ID'),
      },
      outputSchema: fixPlanOutputShape,
      annotations: READ_ONLY,
    },
    async ({ domain_id, site_analysis_id }) => {
      if (Boolean(domain_id) === Boolean(site_analysis_id)) {
        return errorResult(
          'Pass exactly one of domain_id or site_analysis_id. Call list_domains to find a domain_id.',
        );
      }
      try {
        const path = domain_id
          ? `/domains/${domain_id}/fix-plan`
          : `/site-analyses/${site_analysis_id}/fix-plan`;
        const data = await api('GET', path);
        return {
          content: text(formatFixPlan(data)),
          structuredContent: { ...fixPlanStructuredContent(data) },
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );
}
