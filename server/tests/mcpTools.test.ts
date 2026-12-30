import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerGenReadyTools, GENREADY_TOOL_NAMES, type ScanWaitOptions } from '../mcp/tools';
import { McpApiError, isPrivateHost, type ApiRequest } from '../mcp/apiClient';

const INSTANT_WAIT: ScanWaitOptions = { budgetMs: 1_000, pollIntervalMs: 0, sleep: async () => {} };

const REPORT_ID = '11111111-1111-1111-1111-111111111111';
const DOMAIN_ID = '22222222-2222-2222-2222-222222222222';
const RUN_ID = '33333333-3333-3333-3333-333333333333';

const completedReport = {
  data: {
    reportId: REPORT_ID,
    url: 'https://example.com',
    scope: 'full',
    status: 'completed',
    scores: { overall: 70, content: 60, crawlability: 80, details: {} },
    recommendations: [],
    fixChecklist: [
      {
        severity: 'high',
        category: 'crawlability',
        metric: 'AI Access Rules',
        problem: 'GPTBot is blocked in robots.txt.',
        fix: 'Review your robots.txt.',
      },
    ],
    locked: [],
  },
};

const fixPlan = {
  data: {
    domainId: DOMAIN_ID,
    siteAnalysisId: RUN_ID,
    generatedAt: '2026-09-15T08:00:00.000Z',
    actions: [],
  },
};

async function connect(api: ApiRequest, scanWait: ScanWaitOptions = INSTANT_WAIT) {
  const server = new McpServer({ name: 'genready', version: 'test' });
  registerGenReadyTools(server, api, scanWait);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function textOf(result: any): string {
  return (result.content ?? []).map((c: any) => c.text ?? '').join('\n');
}

describe('GenReady MCP tools', () => {
  let api: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    api = vi.fn();
  });

  it('registers the full tool set, including fix plan and domains', async () => {
    const client = await connect(api as unknown as ApiRequest);
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([...GENREADY_TOOL_NAMES].sort());
    expect(GENREADY_TOOL_NAMES).toEqual(
      expect.arrayContaining(['analyze_website', 'get_report', 'get_fix_plan', 'list_domains']),
    );
  });

  it('marks read tools read-only and the scan tool as spending and open-world', async () => {
    const client = await connect(api as unknown as ApiRequest);
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));

    expect(byName.get_report.annotations?.readOnlyHint).toBe(true);
    expect(byName.get_fix_plan.annotations?.readOnlyHint).toBe(true);
    expect(byName.list_domains.annotations?.readOnlyHint).toBe(true);
    expect(byName.analyze_website.annotations?.readOnlyHint).toBe(false);
    expect(byName.analyze_website.annotations?.openWorldHint).toBe(true);
    expect(byName.analyze_website.description).toMatch(/credit/i);
  });

  it('get_report returns the fix checklist as text and structured content', async () => {
    api.mockResolvedValue(completedReport);
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'get_report',
      arguments: { report_id: REPORT_ID },
    });

    expect(api).toHaveBeenCalledWith('GET', `/reports/${REPORT_ID}`);
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('AI Access Rules');
    expect(result.structuredContent.fixChecklist).toHaveLength(1);
    expect(result.structuredContent.fixChecklist[0].metric).toBe('AI Access Rules');
  });

  it('analyze_website returns structured content for a still-running scan', async () => {
    api.mockResolvedValue({ data: { reportId: REPORT_ID, status: 'queued', scope: 'full' } });
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'analyze_website',
      arguments: { url: 'https://example.com', wait: false },
    });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ reportId: REPORT_ID, status: 'queued' });
    expect(textOf(result)).toContain('check_status');
    expect(api).toHaveBeenCalledTimes(1);
  });

  describe('analyze_website waiting', () => {
    const queued = { data: { reportId: REPORT_ID, status: 'queued', scope: 'full' } };

    function route(statuses: string[]) {
      let polls = 0;
      return vi.fn(async (method: string, path: string) => {
        if (method === 'POST') return queued;
        if (path.endsWith('/status')) {
          const status = statuses[Math.min(polls, statuses.length - 1)];
          polls += 1;
          return { data: { reportId: REPORT_ID, status } };
        }
        return completedReport;
      });
    }

    it('starts the scan in async mode so the 30s request timeout cannot swallow the report ID', async () => {
      const api = route(['completed']);
      const client = await connect(api as unknown as ApiRequest);

      await client.callTool({ name: 'analyze_website', arguments: { url: 'https://example.com' } });

      expect(api).toHaveBeenCalledWith('POST', '/analyze', {
        url: 'https://example.com',
        scope: 'full',
        options: { waitForCompletion: false },
      });
    });

    it('polls until the scan completes and returns the checklist', async () => {
      const api = route(['analyzing', 'analyzing', 'completed']);
      const client = await connect(api as unknown as ApiRequest);

      const result: any = await client.callTool({
        name: 'analyze_website',
        arguments: { url: 'https://example.com' },
      });

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent.fixChecklist[0].metric).toBe('AI Access Rules');
      expect(api).toHaveBeenCalledWith('GET', `/reports/${REPORT_ID}`);
    });

    it('hands back the report ID when the scan outlasts the wait budget', async () => {
      const api = route(['analyzing']);
      const client = await connect(api as unknown as ApiRequest, {
        budgetMs: 20,
        pollIntervalMs: 5,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });

      const result: any = await client.callTool({
        name: 'analyze_website',
        arguments: { url: 'https://example.com' },
      });

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent.reportId).toBe(REPORT_ID);
      expect(textOf(result)).toContain('check_status');
    });

    it('counts the time spent starting the scan against the wait budget', async () => {
      const slowStart = vi.fn(async (method: string) => {
        if (method === 'POST') {
          await new Promise((r) => setTimeout(r, 40));
          return queued;
        }
        return { data: { reportId: REPORT_ID, status: 'analyzing' } };
      });
      const client = await connect(slowStart as unknown as ApiRequest, {
        budgetMs: 30,
        pollIntervalMs: 5,
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      });

      const result: any = await client.callTool({
        name: 'analyze_website',
        arguments: { url: 'https://example.com' },
      });

      expect(result.structuredContent.reportId).toBe(REPORT_ID);
      expect(slowStart).toHaveBeenCalledTimes(1); // no poll once the budget is spent
    });

    it('keeps the report ID when a status poll fails', async () => {
      const api = vi.fn(async (method: string) => {
        if (method === 'POST') return queued;
        throw new McpApiError(503, 'unavailable');
      });
      const client = await connect(api as unknown as ApiRequest);

      const result: any = await client.callTool({
        name: 'analyze_website',
        arguments: { url: 'https://example.com' },
      });

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent.reportId).toBe(REPORT_ID);
    });

    it('reports a failed scan as an error that names the report', async () => {
      const api = route(['failed']);
      const client = await connect(api as unknown as ApiRequest);

      const result: any = await client.callTool({
        name: 'analyze_website',
        arguments: { url: 'https://example.com' },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(REPORT_ID);
      expect(textOf(result)).toContain('Check that the page is publicly reachable');
    });

    it('says why a scan failed, and gives no advice to try a refused page again', async () => {
      const reason = 'example.com refused our crawler, GenReadyBot, with HTTP 403 (forbidden).';
      const states = route(['failed']);
      const api = vi.fn(async (method: string, path: string) => {
        if (path === `/reports/${REPORT_ID}`) {
          throw new McpApiError(422, reason, 'ANALYSIS_FAILED');
        }
        return states(method, path);
      });
      const client = await connect(api as unknown as ApiRequest);

      const result: any = await client.callTool({
        name: 'analyze_website',
        arguments: { url: 'https://example.com' },
      });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(REPORT_ID);
      expect(textOf(result)).toContain(reason);
      expect(textOf(result)).not.toMatch(/retry/i);
    });
  });

  it('get_fix_plan reads the latest plan for a domain', async () => {
    api.mockResolvedValue(fixPlan);
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'get_fix_plan',
      arguments: { domain_id: DOMAIN_ID },
    });

    expect(api).toHaveBeenCalledWith('GET', `/domains/${DOMAIN_ID}/fix-plan`);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      domainId: DOMAIN_ID,
      siteAnalysisId: RUN_ID,
      actions: [],
    });
  });

  it('get_fix_plan reads a specific site analysis run', async () => {
    api.mockResolvedValue(fixPlan);
    const client = await connect(api as unknown as ApiRequest);

    await client.callTool({ name: 'get_fix_plan', arguments: { site_analysis_id: RUN_ID } });

    expect(api).toHaveBeenCalledWith('GET', `/site-analyses/${RUN_ID}/fix-plan`);
  });

  it('get_fix_plan rejects a call naming neither or both targets without calling the API', async () => {
    const client = await connect(api as unknown as ApiRequest);

    const neither: any = await client.callTool({ name: 'get_fix_plan', arguments: {} });
    const both: any = await client.callTool({
      name: 'get_fix_plan',
      arguments: { domain_id: DOMAIN_ID, site_analysis_id: RUN_ID },
    });

    expect(neither.isError).toBe(true);
    expect(textOf(neither)).toContain('list_domains');
    expect(both.isError).toBe(true);
    expect(api).not.toHaveBeenCalled();
  });

  it('explains a missing domain:read scope with a concrete recovery step', async () => {
    api.mockRejectedValue(
      new McpApiError(403, 'API key does not have the required scope: domain:read', 'FORBIDDEN'),
    );
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({ name: 'list_domains', arguments: {} });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('domain:read');
    expect(textOf(result)).toMatch(/new API key/i);
  });

  it('tells the agent to stop when credits are exhausted', async () => {
    api.mockRejectedValue(new McpApiError(402, 'API credit limit reached', 'CREDITS_EXHAUSTED'));
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'analyze_website',
      arguments: { url: 'https://example.com' },
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/credit/i);
    expect(textOf(result)).toMatch(/do not retry/i);
  });

  it.each([
    ['verify_findings', 402, 'UPGRADE_REQUIRED', 'Fix verification is included with paid plans.'],
    [
      'start_site_analysis',
      429,
      'SITE_ANALYSIS_LIMIT',
      'Site analysis is included with paid plans.',
    ],
  ])(
    '%s on a plan without it names the plan, not credits or a wait',
    async (name, status, code, message) => {
      api.mockRejectedValue(new McpApiError(status, message, code));
      const client = await connect(api as unknown as ApiRequest);

      const result: any = await client.callTool({ name, arguments: { domain_id: DOMAIN_ID } });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(message);
      expect(textOf(result)).toMatch(/do not retry/i);
      expect(textOf(result)).not.toMatch(/credit limit|wait about a minute/i);
    },
  );

  it.each(['RATE_LIMITED', undefined])(
    'waits a minute after a 429 with the code %s',
    async (code) => {
      api.mockRejectedValue(new McpApiError(429, 'Too many requests.', code));
      const client = await connect(api as unknown as ApiRequest);

      const result: any = await client.callTool({ name: 'list_domains', arguments: {} });

      expect(textOf(result)).toMatch(/wait about a minute/i);
    },
  );

  it('get_artifact says that it needs a paid plan', async () => {
    const client = await connect(api as unknown as ApiRequest);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'get_artifact')!.description).toMatch(/paid plans/);
  });

  it('shows what it already knew about a finding, so the agent does not redo it', async () => {
    api.mockResolvedValue({
      data: {
        findings: [
          {
            id: 'crawl.robots.ai_blocked~a1b2',
            ruleId: 'crawl.robots.ai_blocked',
            metric: 'AI Access Rules',
            category: 'crawlability',
            severity: 'high',
            determinism: 'deterministic',
            agentPolicy: 'apply',
            fixType: 'file',
            scope: { level: 'page', urls: ['https://example.com'], affectedPageCount: 1 },
            problem: 'GPTBot is blocked.',
            fix: { summary: 'Allow AI crawlers.' },
            verify: { mode: 'assert' },
            evidence: { excerpts: [] },
            state: {
              status: 'regressed',
              firstSeenAt: '2026-09-01T00:00:00.000Z',
              lastVerifiedAt: '2026-09-10T00:00:00.000Z',
            },
          },
        ],
      },
    });
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'get_findings',
      arguments: { report_id: REPORT_ID },
    });

    expect(result.structuredContent.findings[0].state).toMatchObject({ status: 'regressed' });
    // And an agent reading only the text still learns it came back.
    expect(textOf(result)).toMatch(/came back after being confirmed fixed/);
    expect(textOf(result)).toMatch(/Known: regressed/);
    // An agent on Free cannot verify, so the next step names the other way.
    expect(textOf(result)).toMatch(
      /verify_findings[^\n]*paid plan[^\n]*Free plan[^\n]*analyze_website/,
    );
  });

  it('records a fix an agent has made, and says what comes next', async () => {
    api.mockResolvedValue({
      data: {
        id: 'crawl.robots.ai_blocked~a1b2',
        ruleId: 'crawl.robots.ai_blocked',
        status: 'fixed_pending',
      },
    });
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'update_finding',
      arguments: { finding_id: 'crawl.robots.ai_blocked~a1b2', status: 'fixed_pending' },
    });

    expect(api).toHaveBeenCalledWith(
      'PATCH',
      '/findings/crawl.robots.ai_blocked~a1b2',
      expect.objectContaining({ status: 'fixed_pending' }),
    );
    expect(textOf(result)).toMatch(/verify_findings/);
  });

  it('will not silence a finding without saying why', async () => {
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'update_finding',
      arguments: { finding_id: 'crawl.robots.ai_blocked~a1b2', status: 'ignored' },
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/reason/i);
    // Caught before it costs a round trip.
    expect(api).not.toHaveBeenCalled();
  });

  it('accepts max_pages up to the largest plan cap', async () => {
    api.mockResolvedValue({
      data: { siteAnalysisId: RUN_ID, status: 'discovering', pageCapForPlan: 5000 },
    });
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'start_site_analysis',
      arguments: { domain_id: DOMAIN_ID, max_pages: 5000 },
    });

    expect(result.isError).toBeFalsy();
    expect(api).toHaveBeenCalledWith('POST', `/domains/${DOMAIN_ID}/site-analyses`, {
      curation: { mode: 'auto', maxPages: 5000 },
    });
  });

  it('starts a site analysis and says what it will cost', async () => {
    api.mockResolvedValue({
      data: { siteAnalysisId: RUN_ID, status: 'discovering', pageCapForPlan: 50 },
    });
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({
      name: 'start_site_analysis',
      arguments: { domain_id: DOMAIN_ID, max_pages: 25, exclude: ['*/staging/*'] },
    });

    expect(api).toHaveBeenCalledWith('POST', `/domains/${DOMAIN_ID}/site-analyses`, {
      curation: { mode: 'auto', maxPages: 25, exclude: ['*/staging/*'] },
    });
    expect(textOf(result)).toContain(RUN_ID);
    // An agent about to use the weekly analysis should be told so.
    expect(textOf(result)).toMatch(/uses no credits/i);
    expect(textOf(result)).toMatch(/next analysis of this site is available in 7 days/i);
    expect(textOf(result)).toMatch(/robots\.txt.*does not use the weekly analysis/i);
  });

  it('names no weekly limit after the start in a self-hosted copy', async () => {
    vi.stubEnv('SELF_HOSTED', '1');
    api.mockResolvedValue({
      data: { siteAnalysisId: RUN_ID, status: 'discovering', pageCapForPlan: 5000 },
    });
    const client = await connect(api as unknown as ApiRequest);
    const result = await client.callTool({
      name: 'start_site_analysis',
      arguments: { domain_id: DOMAIN_ID },
    });
    vi.unstubAllEnvs();
    expect(textOf(result)).toContain(
      'It scans at most 5000 pages. You can start the next analysis of this site at any time.',
    );
    expect(textOf(result)).not.toMatch(/credit|7 days|weekly|this plan/i);
  });

  it('marks starting a site analysis as spending, not a read', async () => {
    const client = await connect(api as unknown as ApiRequest);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'start_site_analysis');

    expect(tool?.annotations?.readOnlyHint).toBe(false);
    expect(tool?.annotations?.openWorldHint).toBe(true);
  });

  it('never leaks unexpected internal error text', async () => {
    api.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2'));
    const client = await connect(api as unknown as ApiRequest);

    const result: any = await client.callTool({ name: 'get_usage', arguments: {} });

    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain('hunter2');
    expect(textOf(result)).not.toContain('10.0.0.5');
  });
});

describe('isPrivateHost', () => {
  it('accepts loopback and RFC 1918 addresses', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
    ]) {
      expect(isPrivateHost(host)).toBe(true);
    }
  });

  it('rejects public addresses, including 172.x outside 172.16.0.0/12', () => {
    for (const host of [
      '172.217.16.46',
      '172.64.0.1',
      '172.15.0.1',
      '8.8.8.8',
      'genready.ai',
      '999.1.1.1',
    ]) {
      expect(isPrivateHost(host)).toBe(false);
    }
  });
});

describe('/docs/mcp tool reference', () => {
  it('documents exactly the registered tools', async () => {
    const { MCP_TOOL_DOCS } = await import('../../client/src/components/mcp-tool-reference');
    expect(MCP_TOOL_DOCS.map((t) => t.name).sort()).toEqual([...GENREADY_TOOL_NAMES].sort());
  });

  // A number in the text goes wrong with every new tool.
  it('names no number of tools on the page', () => {
    const page = readFileSync('client/src/pages/mcp-docs.tsx', 'utf8').replace(/\s+/g, ' ');
    expect(page).not.toMatch(/\b(\d+|two|three|four|five|six|seven|eight|nine|ten) tools\b/i);
  });
});

describe('mcp-server/README.md', () => {
  it('lists exactly the registered tools', () => {
    const readme = readFileSync('mcp-server/README.md', 'utf8');
    const table = readme.slice(readme.indexOf('## Tools'), readme.indexOf('## Environment'));
    const names = [...table.matchAll(/^\| `(\w+)`/gm)].map((m) => m[1]);
    expect(names.sort()).toEqual([...GENREADY_TOOL_NAMES].sort());
    // A site scan uses no credits, and the plan sets its pages.
    expect(table).not.toMatch(/per page|25 pages/);
  });
});
