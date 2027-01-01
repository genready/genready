/**
 * The GenReady MCP tool set. One registration, served by the hosted endpoint
 * (Streamable HTTP and legacy SSE). The published stdio package proxies to the
 * hosted endpoint rather than re-implementing these, so there is exactly one
 * copy of every tool definition.
 */
import { ownText } from '@shared/planSentences';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { MAX_SITE_ANALYSIS_PAGES } from '@shared/plans';
import { McpApiError, toolErrorMessage, type ApiRequest } from './apiClient';
import {
  domainsStructuredContent,
  findingsStructuredContent,
  fixPlanStructuredContent,
  formatAsync,
  formatDomains,
  artifactStructuredContent,
  formatArtifact,
  formatFindings,
  formatFixPlan,
  formatReport,
  formatReportList,
  formatStatus,
  formatUsage,
  formatVerification,
  reportStructuredContent,
  sanitizeUntrusted,
  verificationStructuredContent,
} from './format';
import { withOwnToolTexts } from './selfHostTools';
import { AI_BOT_TOOL_NAMES, registerAiBotTools } from './aiBotTools';
import {
  registerVisibilityResultsTool,
  VISIBILITY_RESULTS_TOOL_NAMES,
} from './visibilityResultsTool';
import { registerVisibilityTools, VISIBILITY_TOOL_NAMES } from './visibilityTools';

export const GENREADY_TOOL_NAMES = [
  'analyze_website',
  'get_report',
  'get_findings',
  'verify_findings',
  'get_artifact',
  'update_finding',
  'start_site_analysis',
  'check_status',
  'list_reports',
  'get_usage',
  'list_domains',
  'get_fix_plan',
  ...VISIBILITY_RESULTS_TOOL_NAMES,
  ...VISIBILITY_TOOL_NAMES,
  ...AI_BOT_TOOL_NAMES,
] as const;

/** verify_findings: the server stops fetching at 15s and cuts requests at 30s. */
const VERIFY_TIMEOUT_MS = 28_000;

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

/** Why a scan ended without a report, in the words of the API, or null. Never throws. */
async function scanFailureReason(api: ApiRequest, reportId: string): Promise<string | null> {
  try {
    await api('GET', `/reports/${reportId}`);
    return null;
  } catch (err) {
    return err instanceof McpApiError && err.code === 'ANALYSIS_FAILED' ? err.message : null;
  }
}

type ScanOutcome = 'completed' | 'failed' | 'running';

/** Poll a scan's status until it finishes or the budget runs out. Never throws. */
async function waitForScan(
  api: ApiRequest,
  reportId: string,
  wait: ScanWaitOptions,
  startedAt: number,
): Promise<ScanOutcome> {
  // The budget covers the whole tool call, including starting the scan.
  const deadline = startedAt + wait.budgetMs;
  while (Date.now() + wait.pollIntervalMs < deadline) {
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
  status: z.string().optional(),
  error: z.string().optional(),
  blockedRun: z.object({ siteAnalysisId: z.string(), error: z.string() }).optional(),
  failedPages: z.number().optional(),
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

const findingsOutputShape = {
  findings: z.array(
    z
      .object({
        id: z.string(),
        ruleId: z.string(),
        metric: z.string(),
        category: z.string(),
        severity: z.string(),
        determinism: z.string(),
        agentPolicy: z.string(),
        fixType: z.string(),
        scope: z
          .object({
            level: z.string(),
            urls: z.array(z.string()),
            affectedPageCount: z.number(),
          })
          .passthrough(),
        problem: z.string(),
        fix: z.string(),
        verify: z.string(),
        evidence: z.array(z.string()),
        // Present once a scan has seen this finding before: open, fixed_pending,
        // verified, regressed or ignored.
        state: z
          .object({
            status: z.string(),
            reason: z.string().optional(),
            lastVerifiedAt: z.string().optional(),
            firstSeenAt: z.string().optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough(),
  ),
};

const verificationOutputShape = {
  checkedAt: z.string().optional(),
  summary: z
    .object({
      verified: z.number().optional(),
      stillFailing: z.number().optional(),
      unverifiable: z.number().optional(),
    })
    .passthrough()
    .optional(),
  results: z.array(
    z
      .object({
        findingId: z.string(),
        ruleId: z.string(),
        status: z.string(),
        reason: z.string().optional(),
        checks: z.array(
          z.object({ check: z.string(), passed: z.boolean(), detail: z.string() }).passthrough(),
        ),
      })
      .passthrough(),
  ),
};

const artifactOutputShape = {
  kind: z.string(),
  filename: z.string(),
  contentType: z.string(),
  content: z.string(),
  changed: z.boolean(),
  containsSiteText: z.boolean(),
  needsHumanInput: z.boolean(),
  notes: z.array(z.string()),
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
  mcpServer: McpServer,
  api: ApiRequest,
  scanWait: ScanWaitOptions = DEFAULT_SCAN_WAIT,
): void {
  const server = withOwnToolTexts(mcpServer);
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
      const startedAt = Date.now();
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

      const outcome = await waitForScan(api, pending.reportId, scanWait, startedAt);
      if (outcome === 'running') return asyncResult();
      if (outcome === 'failed') {
        const reason = await scanFailureReason(api, pending.reportId);
        return errorResult(
          `The scan of ${url} failed (report ID ${pending.reportId}). ${reason ?? 'Check that the page is publicly reachable over http(s), then retry once.'}${ownText(' A failed scan does not use a credit.', '')}`,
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
        "Read a stored page report by report ID: the scores and the prioritized fix checklist, with a note on any parts locked on the account's plan. Use it when you already have a report ID (from analyze_website, check_status or list_reports). It reads saved data and never rescans, so it shows the page as it was when scanned; call analyze_website to see changes. Returns an error if the ID is unknown or belongs to another account. Free: does not use a credit.",
      inputSchema: {
        report_id: z
          .string()
          .uuid()
          .describe(
            'Report ID (UUID) from analyze_website, check_status or list_reports, for example 3f2b8c1e-9a4d-4b7e-8c21-5d6e7f8a9b0c',
          ),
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
    'get_findings',
    {
      title: 'List findings for a page or site',
      description:
        "Findings are the fix list keyed by rule: each carries a stable id that survives re-scans, a policy saying whether an agent may apply the fix unattended ('apply') or should only propose it, and whether a fix can be confirmed by one cheap fetch. Pass exactly one of report_id (the findings of one page) or domain_id (the findings of the latest site analysis), otherwise it returns an error. Use get_report instead if you only need scores. Pass the ids it returns to verify_findings, update_finding and get_artifact. Read-only. Free: does not use a credit.",
      inputSchema: {
        report_id: z
          .string()
          .uuid()
          .optional()
          .describe('Report ID (UUID), for the findings of one page. Omit if you pass domain_id.'),
        domain_id: z
          .string()
          .uuid()
          .optional()
          .describe(
            'Domain ID (UUID) from list_domains, for the latest site analysis. Omit if you pass report_id.',
          ),
      },
      outputSchema: findingsOutputShape,
      annotations: READ_ONLY,
    },
    async ({ report_id, domain_id }) => {
      if (Boolean(report_id) === Boolean(domain_id)) {
        return errorResult('Pass exactly one of report_id or domain_id.');
      }
      try {
        const path = report_id ? `/reports/${report_id}` : `/domains/${domain_id}/fix-plan`;
        const data = await api('GET', path);
        return {
          content: text(formatFindings(data)),
          structuredContent: { ...findingsStructuredContent(data) },
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'verify_findings',
    {
      title: 'Check whether fixes landed',
      description:
        'Re-check findings after deploying a fix. Fetches the live page once per check, with no analysis and no credit, and answers verified, still_failing or unverifiable per finding. Use this instead of re-running analyze_website. Pass exactly one of report_id, domain_id or site_analysis_id, and optionally the finding ids to check. Included with paid plans.',
      inputSchema: {
        report_id: z.string().uuid().optional().describe('Report ID whose findings to re-check'),
        domain_id: z.string().uuid().optional().describe('Domain ID, for its latest site analysis'),
        site_analysis_id: z.string().uuid().optional().describe('A specific site analysis run'),
        finding_ids: z
          .array(z.string())
          .max(100)
          .optional()
          .describe('Finding ids from get_findings. Omit to check them all.'),
      },
      outputSchema: verificationOutputShape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ report_id, domain_id, site_analysis_id, finding_ids }) => {
      const targets = [report_id, domain_id, site_analysis_id].filter(Boolean);
      if (targets.length !== 1) {
        return errorResult('Pass exactly one of report_id, domain_id or site_analysis_id.');
      }
      try {
        const data = await api(
          'POST',
          '/findings/verify',
          {
            ...(report_id ? { reportId: report_id } : {}),
            ...(domain_id ? { domainId: domain_id } : {}),
            ...(site_analysis_id ? { siteAnalysisId: site_analysis_id } : {}),
            ...(finding_ids?.length ? { findingIds: finding_ids } : {}),
          },
          // The server stops fetching at 15s and cuts requests at 30s. The 10s
          // default would abort a check that is working as designed.
          VERIFY_TIMEOUT_MS,
        );
        return {
          content: text(formatVerification(data)),
          structuredContent: { ...verificationStructuredContent(data) },
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'get_artifact',
    {
      title: 'Get a file to commit',
      description:
        "Generate a file that fixes a deterministic finding: 'robots_txt' (lets the AI search bots in and leaves other rules alone), 'llms_txt' (lists the site's real pages) or 'jsonld' (a script block for one page). Anything we did not measure comes back as TODO rather than a guess, so check needsHumanInput before committing. Pass exactly one of report_id or domain_id. Uses no credit. Included with paid plans.",
      inputSchema: {
        kind: z.enum(['robots_txt', 'llms_txt', 'jsonld']).describe('Which file to generate'),
        report_id: z.string().uuid().optional().describe('Report ID, for a page-scoped artifact'),
        domain_id: z.string().uuid().optional().describe('Domain ID, for a site-scoped artifact'),
      },
      outputSchema: artifactOutputShape,
      annotations: READ_ONLY,
    },
    async ({ kind, report_id, domain_id }) => {
      if (Boolean(report_id) === Boolean(domain_id)) {
        return errorResult('Pass exactly one of report_id or domain_id.');
      }
      try {
        const params = new URLSearchParams(
          report_id ? { reportId: report_id } : { domainId: domain_id! },
        );
        const data = await api('GET', `/artifacts/${kind}?${params.toString()}`);
        return {
          content: text(formatArtifact(data)),
          structuredContent: { ...artifactStructuredContent(data) },
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'update_finding',
    {
      title: 'Record what you did about a finding',
      description:
        "Remember a decision so a later session does not redo it. 'fixed_pending' means you changed something and it is not deployed or confirmed yet; 'ignored' silences a finding and requires a reason; 'open' undoes either. You cannot set 'verified': that is earned by calling verify_findings against the live site. Free: does not use a credit.",
      inputSchema: {
        finding_id: z.string().min(3).describe('Finding id from get_findings'),
        status: z
          .enum(['open', 'fixed_pending', 'ignored'])
          .describe(
            "'fixed_pending' after making a change, 'ignored' to silence it, 'open' to undo",
          ),
        reason: z
          .string()
          .max(500)
          .optional()
          .describe('Why. Required when ignoring, and worth writing for the next session.'),
        ignored_until: z
          .string()
          .optional()
          .describe('ISO timestamp when an ignore should lapse. Omit to ignore indefinitely.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ finding_id, status, reason, ignored_until }) => {
      if (status === 'ignored' && !reason?.trim()) {
        return errorResult(
          'Ignoring a finding needs a reason. Say why in one line, so the next session does not undo it blindly.',
        );
      }
      try {
        const data = await api('PATCH', `/findings/${encodeURIComponent(finding_id)}`, {
          status,
          ...(reason ? { reason } : {}),
          ...(ignored_until ? { ignoredUntil: ignored_until } : {}),
        });
        const updated = (data as any)?.data ?? {};
        return {
          content: text(
            `Recorded: ${updated.ruleId ?? finding_id} is now ${updated.status ?? status}.${
              updated.reason ? ` Reason: ${sanitizeUntrusted(updated.reason, 300)}` : ''
            }\n\nNext: after deploying, call verify_findings to confirm the fix against the live site.`,
          ),
        };
      } catch (err) {
        return errorResult(toolErrorMessage(err));
      }
    },
  );

  server.registerTool(
    'start_site_analysis',
    {
      title: 'Scan a whole site',
      description:
        'Start a site-wide analysis and let it pick its own pages: the homepage first, then the sections covering the most pages, since a template problem there repeats across the site. Uses no credits: each site gets one analysis a week, from the dashboard or from an agent, and the plan caps the pages of a run. Returns immediately. Over an API key it requires the Start site scans (site:analyze) scope.',
      inputSchema: {
        domain_id: z.string().uuid().describe('Domain ID from list_domains'),
        max_pages: z
          .number()
          .int()
          .min(1)
          .max(MAX_SITE_ANALYSIS_PAGES)
          .optional()
          .describe(
            ownText('Your own ceiling on pages, below the plan cap', 'The most pages to scan'),
          ),
        include: z
          .array(z.string())
          .max(50)
          .optional()
          .describe('Only scan URLs matching these patterns. `*` is the wildcard.'),
        exclude: z
          .array(z.string())
          .max(50)
          .optional()
          .describe('Never scan URLs matching these. Applied after include.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ domain_id, max_pages, include, exclude }) => {
      try {
        const data = await api('POST', `/domains/${encodeURIComponent(domain_id)}/site-analyses`, {
          curation: {
            mode: 'auto',
            ...(max_pages ? { maxPages: max_pages } : {}),
            ...(include?.length ? { include } : {}),
            ...(exclude?.length ? { exclude } : {}),
          },
        });
        const started = (data as any)?.data ?? {};
        return {
          content: text(
            [
              `Site analysis started: \`${started.siteAnalysisId ?? 'unknown'}\``,
              '',
              'It discovers pages, picks them itself and begins scanning. Nothing else is needed from you now.',
              ownText(
                `It uses no credits${
                  started.pageCapForPlan
                    ? `, and this plan scans at most ${started.pageCapForPlan} pages`
                    : ''
                }. The next analysis of this site is available in 7 days. If the robots.txt of the site does not let us scan it, the run does not use the weekly analysis.`,
                `It scans at most ${started.pageCapForPlan ?? MAX_SITE_ANALYSIS_PAGES} pages. You can start the next analysis of this site at any time.`,
              ),
              '',
              'Next: call get_fix_plan with this domain_id once it finishes, then fix the `apply` findings and verify them.',
            ].join('\n'),
          ),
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
      description:
        'Check the progress of one page scan by report ID. Returns its status (queued, processing, complete or failed), a progress percentage when known, and which tool to call next. Use it when analyze_website returned a report ID before the scan finished, or after you started a scan with wait=false. Poll every few seconds, not in a tight loop. For a whole-site run started with start_site_analysis, call get_fix_plan instead. Returns an error if the report ID is unknown. Read-only. Free: does not use a credit.',
      inputSchema: {
        report_id: z
          .string()
          .uuid()
          .describe('Report ID (UUID) returned by analyze_website, for the scan to check'),
      },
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
        "List the page reports this account has generated, newest first. Each entry has the report ID, URL, overall score, status and creation time. Use it to find a report ID for get_report or get_findings, or to see which pages were already scanned before spending a credit on analyze_website. Filter by URL or status; results come in pages of up to 100, so check the page count at the top of the output and request the next page for more. Read-only. Free: does not use a credit. Returns 'No reports found.' when nothing matches.",
      inputSchema: {
        page: z.number().int().min(1).default(1).describe('Page number, starting at 1'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .default(20)
          .describe('Results per page, 1 to 100 (default 20)'),
        status: z
          .string()
          .optional()
          .describe(
            "Only reports with this status: 'complete', 'processing', 'queued' or 'failed'. Omit for all.",
          ),
        url: z
          .string()
          .optional()
          .describe(
            "Only reports whose URL contains this text, for example 'example.com/pricing'. Omit for all.",
          ),
      },
      annotations: READ_ONLY,
    },
    async ({ page, limit, status, url }) => {
      try {
        const params = new URLSearchParams({ page: String(page), limit: String(limit) });
        if (status) params.set('status', status);
        if (url) params.set('url', url);
        const data = await api('GET', `/reports?${params.toString()}`);
        return { content: text(formatReportList(data, page, Boolean(status || url))) };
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

  registerVisibilityResultsTool(server, api);
  registerVisibilityTools(server, api);
  registerAiBotTools(server, api);
}
