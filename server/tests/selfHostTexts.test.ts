/** A self-hosted copy has no plans: its API, its tools and its messages name none. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Finding } from '@shared/findings/contract';
import type { ApiRequest } from '../mcp/apiClient';
import type { ToolConfig } from '../mcp/selfHostTools';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

const PLAN_TEXT =
  /\/pricing|PRICING\.md|paid plan|paid re-scan|free plan|free-tier|upgrade at|agency|Free gets|\ba week\b|7 days|your plan|plan caps|PLAN_REQUIRED|\bcredits?\b|billing period|@genready\.ai/i;
/** An answer of a tool can also show the name of the plan of the account. */
const COPY_ANSWER_NO = new RegExp(`${PLAN_TEXT.source}|selfhost|this plan starts|free scans`, 'i');
/** The 7 days of a list of visits, and a page of somebody else. */
const TRUE_IN_A_COPY = /in the last 7 days of the range|example\.com\/pricing/;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SELF_HOSTED', '1');
  vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
});
afterEach(() => vi.unstubAllEnvs());

/** Every text in a JSON value, with its place. */
function textsOf(value: unknown, place = ''): [string, string][] {
  if (typeof value === 'string') return [[place, value]];
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, entry]) => textsOf(entry, `${place}/${key}`));
}
const planTexts = (texts: [string, string][]) =>
  texts.filter(([, text]) => PLAN_TEXT.test(text) && !TRUE_IN_A_COPY.test(text));
const emptyDescriptions = (texts: [string, string][]) =>
  texts.filter(([place, text]) => /\/(description|summary|title)$/.test(place) && !text.trim());

type Answer = { content: { text: string }[]; isError?: boolean };
type Tool = ToolConfig & { run: (args: object) => Promise<Answer> };

async function tools(api: ApiRequest = async () => ({})): Promise<Record<string, Tool>> {
  const { registerGenReadyTools } = await import('../mcp/tools');
  const found: Record<string, Tool> = {};
  const server = {
    registerTool: (name: string, config: ToolConfig, run: Tool['run']) =>
      void (found[name] = { ...config, run }),
  };
  registerGenReadyTools(server as unknown as Parameters<typeof registerGenReadyTools>[0], api, {
    budgetMs: 1000,
    pollIntervalMs: 0,
    sleep: async () => {},
  });
  return found;
}

const ID = '22222222-2222-4222-8222-222222222222';
/** One input that is right for every tool. */
const TOOL_INPUT = {
  url: 'https://example.com/',
  scope: 'full',
  wait: true,
  page: 1,
  limit: 20,
  kind: 'robots_txt',
  action: 'dismiss',
  status: 'ignored',
  reason: 'On purpose',
  finding_id: 'f1',
  finding_ids: ['f1'],
  domain_id: ID,
  report_id: ID,
  plan_id: ID,
  place_key: 'https://example.com/a',
};
const FINDING = { id: 'f1', ruleId: 'r1', metric: 'Schema', fix: { summary: 'Add it' } };
/** One answer of the API with the fields that every tool reads. */
const API_ANSWER = {
  id: ID,
  reportId: ID,
  url: 'https://example.com/',
  plan: 'selfhost',
  billingPeriod: { start: '2026-12-01T00:00:00Z', end: '2026-12-31T23:59:59Z' },
  apiCredits: { used: 7, limit: null, remaining: null },
  queue: { position: 1, estimatedStartSeconds: 5, priority: true },
  scores: { overall: 80 },
  fixChecklist: [
    { severity: 'high', category: 'a', metric: 'b', problem: 'c', fix: { summary: 'd' } },
  ],
  findings: [FINDING],
  results: [{ findingId: 'f1', ruleId: 'r1', status: 'unverifiable', checks: [] }],
  domains: [{ id: ID, hostname: 'example.com', verificationStatus: 'verified' }],
  places: [{ kind: 'article', placeKey: 'https://example.com/a', title: 'A' }],
  actions: [{ metric: 'Schema', impactTier: 'high', verifyUrls: ['https://example.com/'] }],
  state: 'ok',
  range: { start: '2026-11-26', end: '2026-12-23' },
  warnings: [],
  groups: [{ group: 'answers', bots: [] }],
  pages: [
    {
      url: 'https://example.com/new',
      visits: 5,
      bots: ['GPTBot'],
      problem: { kind: 'not_scanned' },
    },
  ],
  unconfirmed: 0,
  nextCheck: '2027-01-01',
  waitingFor: null,
  latestWeek: null,
  series: [],
  topSources: [{ host: 'example.org', count: 2 }],
  fixes: [],
  promptChanges: [],
  prompts: [],
};

/** What each tool says when it works, and when the scan it asks for is in a state. */
async function toolAnswers(status: string): Promise<[string, string][]> {
  const reports = { reports: [{ ...API_ANSWER, status }], pagination: { total: 1 } };
  const found = await tools(async (_method, path) => ({
    data: {
      ...API_ANSWER,
      status,
      reports: path.startsWith('/reports?')
        ? reports.reports
        : { used: 0, limit: null, remaining: null },
    },
  }));
  return Promise.all(
    Object.entries(found).map(async ([name, tool]): Promise<[string, string]> => {
      const { content } = await tool.run(TOOL_INPUT);
      return [name, content.map(({ text }) => text).join('\n')];
    }),
  );
}

/** The title, the description and the text of every input of each tool. */
async function toolTexts(): Promise<[string, string][]> {
  return Object.entries(await tools()).flatMap(([name, { title, description, inputSchema }]) => [
    [`${name}/title`, title ?? ''],
    [`${name}/description`, description ?? ''],
    ...Object.entries(inputSchema ?? {}).map(([input, schema]): [string, string] => [
      `${name}/${input}`,
      (schema as { description?: string }).description ?? '',
    ]),
  ]);
}

describe('withoutPlanSentences', () => {
  it('keeps the limits and drops the plans', async () => {
    const { withoutPlanSentences } = await import('@shared/planSentences');
    expect(
      withoutPlanSentences(
        'Checks a fix.\n\nIncluded with paid plans (`a.b`), up to 500 checks per day. Does not use API credits.',
      ),
    ).toBe('Checks a fix.\n\nUp to 500 checks per day.');
    expect(withoutPlanSentences('Reads it. Free. Paid plans only. Requires domain:read.')).toBe(
      'Reads it. Requires domain:read.',
    );
    expect(withoutPlanSentences('Needs a paid plan and the domain:read scope.')).toBe(
      'Needs the domain:read scope.',
    );
  });

  it('has only phrases that a text of the cloud still uses', async () => {
    const { readFileSync } = await import('node:fs');
    const { PLAN_PHRASES } = await import('@shared/planSentences');
    const files = ['tools', 'visibilityTools', 'visibilityResultsTool', 'aiBotTools'].map(
      (name) => `server/mcp/${name}.ts`,
    );
    const source = [
      ...files,
      'server/openapi/generator.ts',
      'client/src/components/mcp-tool-reference.tsx',
    ]
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');
    expect(PLAN_PHRASES.filter(([cloud]) => !source.includes(cloud))).toEqual([]);
  });

  it('changes nothing in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const { withoutPlanSentences } = await import('@shared/planSentences');
    const text = 'Included with paid plans (`a.b`), up to 500 checks.  Agency plans only.';
    expect(withoutPlanSentences(text)).toBe(text);
  });
});

describe('the API reference', () => {
  it('names no plan and no agency route in a self-hosted copy', async () => {
    const { generateOpenAPIDocument } = await import('../openapi/generator');
    const doc = generateOpenAPIDocument();
    const texts = textsOf(doc);
    expect(planTexts(texts)).toEqual([]);
    expect(emptyDescriptions(texts)).toEqual([]);
    expect(Object.keys(doc.paths ?? {})).toContain('/api/v1/domains/{id}/fix-plan');
    expect(Object.keys(doc.paths ?? {}).filter((route) => /clients/.test(route))).toEqual([]);
    // OpenAPI needs a description for every answer.
    type Operations = Record<string, { responses?: Record<string, { description: string }> }>;
    for (const item of Object.values((doc.paths ?? {}) as Record<string, Operations>)) {
      for (const { responses = {} } of Object.values(item)) {
        for (const [status, answer] of Object.entries(responses)) {
          expect(answer.description, status).not.toBe('');
        }
      }
    }
  });

  it('has a place in the document for each text of a self-hosted copy', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const { generateOpenAPIDocument } = await import('../openapi/generator');
    const { COPY_TEXTS } = await import('../openapi/selfHostSpec');
    const doc = generateOpenAPIDocument();
    for (const [place] of COPY_TEXTS) {
      const found = place.reduce<unknown>((at, key) => (at as Record<string, unknown>)?.[key], doc);
      expect(found, place.join(' > ')).toBeDefined();
    }
  });

  it('keeps them in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const { generateOpenAPIDocument } = await import('../openapi/generator');
    const text = JSON.stringify(generateOpenAPIDocument());
    expect(text).toContain('Included with paid plans (`report.fixArtifacts`).');
    expect(text).toContain('https://genready.ai/pricing');
    expect(text).toContain('/api/v1/clients');
    expect(text).toContain('"402"');
  });
});

describe('the MCP tools', () => {
  it('name no plan in a self-hosted copy', async () => {
    const texts = await toolTexts();
    expect(texts.length).toBeGreaterThan(40);
    expect(planTexts(texts)).toEqual([]);
    expect(texts.filter(([, text]) => !text.trim())).toEqual([]);
    expect((await tools()).get_content_ideas.description).toMatch(/Needs the domain:read scope\.$/);
  });

  it('name no monthly limit for content plans in a self-hosted copy', async () => {
    const limit =
      /monthly plans|plans? .*this month|counts? for the month|\bplans? left\b|BRIEF_LIMIT/i;
    expect((await toolTexts()).filter(([, text]) => limit.test(text))).toEqual([]);
    const { create_content_plan, get_content_ideas } = await tools(async () => ({
      data: { ...API_ANSWER, briefsLeft: null },
    }));
    expect(create_content_plan.description).toMatch(/Reply points are ideas/);
    const answer = await get_content_ideas.run(TOOL_INPUT);
    expect(answer.content[0].text).toContain('There is no monthly limit for plans.');
    expect(answer.content[0].text).not.toMatch(limit);

    const { API_SCOPES, scopeDescription } = await import('@shared/apiScopes');
    const scope = API_SCOPES.find(({ id }) => id === 'content:write')!;
    expect(scopeDescription(scope)).toBe(
      'Make plans from the AI visibility list of a site and mark them done or dismissed. Off unless you ask for it.',
    );
    const { MCP_TOOL_DOCS } = await import('../../client/src/components/mcp-tool-reference');
    const { withoutPlanSentences } = await import('@shared/planSentences');
    const docs = MCP_TOOL_DOCS.map(
      ({ description, copy }) => copy?.description ?? withoutPlanSentences(description),
    );
    expect(docs.filter((text) => limit.test(text) || !text)).toEqual([]);

    const { generateOpenAPIDocument } = await import('../openapi/generator');
    const doc = generateOpenAPIDocument();
    expect(textsOf(doc).filter(([, text]) => limit.test(text))).toEqual([]);
    expect(doc.components?.schemas?.VisibilityList).toMatchObject({
      properties: {
        briefsLeft: { type: 'null', description: expect.stringMatching(/^Always null/) },
      },
    });
  });

  it('keep the limit of content plans in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const found = await tools(async () => ({ data: { ...API_ANSWER, briefsLeft: 3 } }));
    expect(found.create_content_plan.description).toContain('1 of 4 monthly plans');
    expect(found.update_content_plan.description).toContain('still counts for the month');
    const answer = await found.get_content_ideas.run(TOOL_INPUT);
    expect(answer.content[0].text).toContain('Plans left this month: 3 of 4.');
    const { generateOpenAPIDocument } = await import('../openapi/generator');
    const doc = generateOpenAPIDocument();
    expect(JSON.stringify(doc)).toContain('The month has no plan left (`BRIEF_LIMIT`)');
    expect(doc.components?.schemas?.VisibilityList).toMatchObject({
      properties: {
        briefsLeft: { type: 'integer', description: 'Plans left for this site this month.' },
      },
    });
  });

  it('say what a site analysis does in a self-hosted copy', async () => {
    const { start_site_analysis } = await tools();
    expect(start_site_analysis.description).toContain(
      'There is no limit on the number of analyses. One analysis scans up to 5,000 pages.',
    );
  });

  it('give no advice about credits in the prompt and the errors', async () => {
    const { registerGenReadyPrompts } = await import('../mcp/prompts');
    const { McpApiError, toolErrorMessage } = await import('../mcp/apiClient');
    const prompts: string[] = [];
    type Prompt = (args: object) => { messages: { content: { text: string } }[] };
    const server = {
      registerPrompt: (_name: string, config: { description?: string }, run: Prompt) =>
        void prompts.push(
          config.description ?? '',
          ...run({ target: 'https://example.com', site: 'example.com' }).messages.map(
            ({ content }) => content.text,
          ),
        ),
    };
    registerGenReadyPrompts(server as unknown as Parameters<typeof registerGenReadyPrompts>[0]);
    expect(prompts.length).toBeGreaterThan(1);
    const errors = [402, 408, 429, 504].map((status) =>
      toolErrorMessage(new McpApiError(status, 'X', 'text')),
    );
    expect([...prompts, ...errors].filter((text) => PLAN_TEXT.test(text))).toEqual([]);
    expect(prompts.filter((text) => /plans a month/.test(text))).toEqual([]);
  });

  it.each(['completed', 'queued', 'failed'])(
    'name no plan and no credit in their answers: %s',
    async (status) => {
      const answers = await toolAnswers(status);
      expect(answers.length).toBeGreaterThan(15);
      expect(answers.filter(([, text]) => !text || /went wrong|undefined/.test(text))).toEqual([]);
      expect(answers.filter(([, text]) => COPY_ANSWER_NO.test(text))).toEqual([]);
    },
  );

  it('name no credit in the text of the handshake', async () => {
    const { serverInstructions } = await import('../mcp/instructions');
    expect(serverInstructions()).not.toMatch(PLAN_TEXT);
    vi.stubEnv('SELF_HOSTED', undefined);
    expect(serverInstructions()).toContain('Each scan uses one credit.');
  });

  it('count the API calls in get_usage', async () => {
    const answers = Object.fromEntries(await toolAnswers('completed'));
    expect(answers.get_usage).toBe(
      [
        '## Usage summary',
        'Month: 2026-12-01 to 2026-12-31',
        'API calls: 7',
        'This server has no monthly limit.',
      ].join('\n'),
    );
  });

  it('keep their answers in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const answers = Object.fromEntries(await toolAnswers('queued'));
    expect(answers.get_usage).toBe(
      [
        '## Usage summary',
        'Plan: selfhost',
        'Billing period: 2026-12-01 to 2026-12-31',
        'Reports: 0 used of unlimited',
        'API credits: 7 used of unlimited',
      ].join('\n'),
    );
    expect(answers.check_status).toContain(
      'The scan starts in about 5 s. Priority queue: this plan starts before free scans.',
    );
    expect(answers.get_ai_bot_visits).toContain(
      'Scan a page that is not scanned with analyze_website (1 API credit).',
    );
  });

  it('keep them in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const texts = await toolTexts();
    expect(texts.filter(([, text]) => /paid plan/.test(text))).toHaveLength(7);
    expect((await tools()).start_site_analysis.description).toContain(
      'Uses no credits: each site gets one analysis a week, from the dashboard or from an agent, and the plan caps the pages of a run.',
    );
  });

  it('never send people to a pricing page of this copy', async () => {
    const { McpApiError, toolErrorMessage } = await import('../mcp/apiClient');
    expect(toolErrorMessage(new McpApiError(402, 'X', 'text'))).not.toMatch(PLAN_TEXT);
  });
});

describe('the check of a fix', () => {
  /** The 2 answers that send the reader to a new scan: a page that changed, and no page. */
  async function reasons(): Promise<(string | undefined)[]> {
    const { verifyFindings } = await import('../services/findings/verifyService');
    const finding = (id: string, urls: string[]) =>
      ({
        id,
        ruleId: 'r1',
        metric: 'Clarity',
        scope: { level: 'page', urls, affectedPageCount: 1 },
        verify: { mode: 'rescore' },
      }) as unknown as Finding;
    const results = await verifyFindings(
      [finding('changed', ['https://example.com/']), finding('no page', [])],
      {
        baselineHash: 'old',
        lookupScoredContent: async () => null,
        fetchResource: async (url) => ({ status: 200, finalUrl: url, body: '<p>New</p>' }),
      },
    );
    return results.map(({ reason }) => reason);
  }

  it('names no credit in a self-hosted copy', async () => {
    expect(await reasons()).toEqual([
      'The page has changed, but Clarity is scored by analysis rather than a single fetch and this version has not been scored yet. Run analyze_website on this URL to confirm the fix.',
      'Clarity is scored by analysis, not by a single fetch. Re-run analyze_website on this URL to confirm the fix.',
    ]);
  });

  it('keeps its answers in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    expect(await reasons()).toEqual([
      expect.stringMatching(/to confirm the fix \(that uses one credit\)\.$/),
      expect.stringMatching(/to confirm the fix \(that uses one credit\)\.$/),
    ]);
  });
});

describe('the consent page', () => {
  const GRANT = ['analyze', 'usage:read', 'site:analyze', 'content:write'];

  it('says in a self-hosted copy what the connection can do there', async () => {
    const { ALL_OAUTH_SCOPES, scopeConsentText } = await import('@shared/oauthScopes');
    const texts = ALL_OAUTH_SCOPES.map(scopeConsentText);
    expect(texts.filter((text) => PLAN_TEXT.test(text) || !text)).toEqual([]);
    expect(GRANT.map(scopeConsentText)).toEqual([
      'Scan a page for AI readiness.',
      'See how many reports and API calls your account made this month.',
      'Scan a whole site on its own, as often as it wants, without asking again. One scan reads up to 5,000 pages.',
      'Make content plans for your sites and mark them done.',
    ]);
  });

  it('keeps its texts in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const { SCOPE_CONSENT_TEXT, scopeConsentText } = await import('@shared/oauthScopes');
    for (const [scope, text] of Object.entries(SCOPE_CONSENT_TEXT)) {
      expect(scopeConsentText(scope)).toBe(text);
    }
    expect(SCOPE_CONSENT_TEXT['site:analyze']).toContain('once a week for each site');
  });
});

describe('the source', () => {
  it('builds every link to the pricing page with pricingHint', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const root = path.resolve(import.meta.dirname, '..');
    const found = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.ts$/.test(name) && !/\.test\.|^tests\//.test(name))
      .filter((name) => {
        const source = readFileSync(path.join(root, name), 'utf8');
        return /\}\/pricing/.test(source) && !/pricingHint/.test(source);
      });
    // Both answer something else in a self-hosted copy.
    expect(found.sort()).toEqual(['ee/errors.ts', 'routes/sitemap.ts']);
  });
});
