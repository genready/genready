/** A self-hosted copy has no plans: its API, its tools and its messages name none. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db', () => ({ db: {}, pool: {} }));
vi.mock('../storage', () => ({ storage: {} }));

const PLAN_TEXT =
  /\/pricing|PRICING\.md|paid plan|paid re-scan|free plan|free-tier|upgrade at|agency/i;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SELF_HOSTED', '1');
  vi.stubEnv('APP_BASE_URL', 'http://localhost:3030');
});
afterEach(() => vi.unstubAllEnvs());

async function toolDescriptions(): Promise<string[]> {
  const { registerGenReadyTools } = await import('../mcp/tools');
  const found: string[] = [];
  const server = {
    registerTool: (name: string, config: { description: string }) =>
      void found.push(`${name}: ${config.description}`),
  };
  registerGenReadyTools(
    server as unknown as Parameters<typeof registerGenReadyTools>[0],
    {} as never,
  );
  return found;
}

describe('withoutPlanSentences', () => {
  it('keeps the limits and drops the plans', async () => {
    const { withoutPlanSentences } = await import('@shared/planSentences');
    expect(
      withoutPlanSentences(
        'Checks a fix.\n\nIncluded with paid plans (`a.b`), up to 500 checks per day. Does not use API credits.',
      ),
    ).toBe('Checks a fix.\n\nUp to 500 checks per day. Does not use API credits.');
    expect(withoutPlanSentences('Reads it. Free. Paid plans only. Requires domain:read.')).toBe(
      'Reads it. Free. Requires domain:read.',
    );
    expect(withoutPlanSentences('Needs a paid plan and the domain:read scope.')).toBe(
      'Needs the domain:read scope.',
    );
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
    expect(
      JSON.stringify(doc, null, 1)
        .split('\n')
        .filter((line) => PLAN_TEXT.test(line)),
    ).toEqual([]);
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
    const texts = await toolDescriptions();
    expect(texts.length).toBeGreaterThan(15);
    expect(texts.filter((text) => PLAN_TEXT.test(text))).toEqual([]);
    expect(texts.find((text) => text.startsWith('get_content_ideas'))).toMatch(
      /Needs the domain:read scope\.$/,
    );
  });

  it('keep them in the cloud', async () => {
    vi.stubEnv('SELF_HOSTED', '0');
    const texts = await toolDescriptions();
    expect(texts.filter((text) => /paid plan/.test(text))).toHaveLength(5);
  });

  it('never send people to a pricing page of this copy', async () => {
    const { McpApiError, toolErrorMessage } = await import('../mcp/apiClient');
    expect(toolErrorMessage(new McpApiError(402, 'X', 'text'))).not.toMatch(PLAN_TEXT);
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
