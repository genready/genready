/** A self-hosted copy has no plans: its API, its tools and its messages name none. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolConfig } from '../mcp/selfHostTools';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

const PLAN_TEXT =
  /\/pricing|PRICING\.md|paid plan|paid re-scan|free plan|free-tier|upgrade at|agency|Free gets|\ba week\b|7 days|your plan|plan caps|PLAN_REQUIRED|\bcredits?\b|billing period|@genready\.ai/i;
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

async function tools(): Promise<Record<string, ToolConfig>> {
  const { registerGenReadyTools } = await import('../mcp/tools');
  const found: Record<string, ToolConfig> = {};
  const server = {
    registerTool: (name: string, config: ToolConfig) => void (found[name] = config),
  };
  registerGenReadyTools(
    server as unknown as Parameters<typeof registerGenReadyTools>[0],
    {} as never,
  );
  return found;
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
    const files = ['tools', 'visibilityTools', 'aiBotTools'].map((name) => `server/mcp/${name}.ts`);
    const source = [...files, 'client/src/components/mcp-tool-reference.tsx']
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
          ...run({ url: 'https://example.com' }).messages.map(({ content }) => content.text),
        ),
    };
    registerGenReadyPrompts(server as unknown as Parameters<typeof registerGenReadyPrompts>[0]);
    expect(prompts.length).toBeGreaterThan(1);
    const errors = [402, 408, 429, 504].map((status) =>
      toolErrorMessage(new McpApiError(status, 'X', 'text')),
    );
    expect([...prompts, ...errors].filter((text) => PLAN_TEXT.test(text))).toEqual([]);
  });

  it('keep them in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const texts = await toolTexts();
    expect(texts.filter(([, text]) => /paid plan/.test(text))).toHaveLength(5);
    expect((await tools()).start_site_analysis.description).toContain(
      'Uses no credits: each site gets one analysis a week, from the dashboard or from an agent, and the plan caps the pages of a run.',
    );
  });

  it('never send people to a pricing page of this copy', async () => {
    const { McpApiError, toolErrorMessage } = await import('../mcp/apiClient');
    expect(toolErrorMessage(new McpApiError(402, 'X', 'text'))).not.toMatch(PLAN_TEXT);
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
      'Make content plans for your sites and mark them done. A site can get 4 new plans a month.',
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
