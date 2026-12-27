/**
 * The addresses of the agent checks. The specifications moved, so a site that
 * follows the old or the new text passes. The new address is one more request
 * to the site: we send it only when the old ones give nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/fetchWithTimeout', () => ({ fetchWithTimeout: vi.fn() }));

import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { hostCache } from '../utils/hostCache';
import { analyzeAgentReadiness } from '../services/agentReadinessAnalysis';
import { agentReadinessArticles } from '../../scripts/seed-data/agent-readiness-articles';
import {
  MCP_CARD,
  MCP_CATALOG_ENTRY,
  OLD_MCP_CARD,
  OLD_SKILLS_INDEX,
  SKILLS_INDEX,
  aiCatalog,
} from './fixtures/agentManifests';

const mockFetch = vi.mocked(fetchWithTimeout);
const HTML = '<html><body><h1>Hello</h1></body></html>';
const CATALOG = '/.well-known/ai-catalog.json';
const SKILLS = '/.well-known/agent-skills/index.json';
const OLD_SKILLS = '/.well-known/skills/index.json';
const OLD_MCP = ['/.well-known/mcp/server-card.json', '/.well-known/mcp.json', '/.well-known/mcp'];

const answer = (body: unknown, type = 'application/json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    headers: { 'content-type': type },
  });

/** A site that has only these files. A number is the status of an answer without a file. */
function site(files: Record<string, unknown>, type?: string) {
  mockFetch.mockImplementation(async (url) => {
    const file = files[new URL(url).pathname];
    if (typeof file === 'number') return new Response('', { status: file });
    return file ? answer(file, type) : new Response('Not Found', { status: 404 });
  });
  return analyzeAgentReadiness('https://example.com/page', HTML);
}

const asked = (part: string) =>
  mockFetch.mock.calls.map(([url]) => new URL(url).pathname).filter((path) => path.includes(part));

beforeEach(() => {
  mockFetch.mockReset();
  hostCache.clear();
});

describe('MCP server card', () => {
  it('passes with the catalog of the final MCP text', async () => {
    const { mcpServerCard } = await site(
      { [CATALOG]: aiCatalog(MCP_CATALOG_ENTRY) },
      'application/ai-catalog+json; charset=utf-8',
    );
    expect(mcpServerCard.status).toBe('detected');
    expect(mcpServerCard.details).toMatchObject({
      path: CATALOG,
      name: MCP_CATALOG_ENTRY.identifier,
    });
  });

  it('passes with a card inside the catalog', async () => {
    const { identifier, type } = MCP_CATALOG_ENTRY;
    const { mcpServerCard } = await site({
      [CATALOG]: aiCatalog({ identifier, type, data: MCP_CARD }),
    });
    expect(mcpServerCard.status).toBe('detected');
  });

  it.each(OLD_MCP)(
    'still passes with a card at %s, and does not ask for the catalog',
    async (path) => {
      const { mcpServerCard } = await site({
        [path]: OLD_MCP_CARD,
        [CATALOG]: aiCatalog(MCP_CATALOG_ENTRY),
      });
      expect(mcpServerCard).toMatchObject({ status: 'detected', details: { path } });
      expect(asked('ai-catalog')).toEqual([]);
    },
  );

  it('reads the card format of today at an old address', async () => {
    const { mcpServerCard } = await site({ [OLD_MCP[0]]: MCP_CARD });
    expect(mcpServerCard.status).toBe('detected');
  });

  it.each([
    ['no MCP server', aiCatalog({ ...MCP_CATALOG_ENTRY, type: 'application/a2a-agent-card+json' })],
    ['no entries', aiCatalog()],
    ['an entry without the card', aiCatalog({ ...MCP_CATALOG_ENTRY, url: undefined })],
    ['no specVersion', { entries: [MCP_CATALOG_ENTRY] }],
    ['a card in place of a catalog', OLD_MCP_CARD],
  ])('does not pass with a catalog that has %s', async (_, catalog) => {
    const { mcpServerCard } = await site({ [CATALOG]: catalog });
    expect(mcpServerCard.status).toBe('not_detected');
  });

  it.each([
    'TODO',
    'http://mcp.example.com/card.json',
    'http://169.254.169.254/latest',
    'https://169.254.169.254/latest',
    'https://[::1]/card.json',
    'https://localhost/card.json',
    'https://mcp.internal/card.json',
    'https://intranet/card.json',
  ])('does not pass with a card at %s, which no agent can open', async (url) => {
    const { mcpServerCard } = await site({
      [CATALOG]: aiCatalog({ ...MCP_CATALOG_ENTRY, url }),
    });
    expect(mcpServerCard.status).toBe('not_detected');
  });

  it.each(['https://mcp.example.com/card.json', '/mcp/card.json'])(
    'passes with a card at %s',
    async (url) => {
      const { mcpServerCard } = await site({
        [CATALOG]: aiCatalog({ ...MCP_CATALOG_ENTRY, url }),
      });
      expect(mcpServerCard.status).toBe('detected');
    },
  );

  it('does not pass with the home page at the address of the catalog', async () => {
    const { mcpServerCard } = await site({ [CATALOG]: HTML }, 'text/html');
    expect(mcpServerCard.status).toBe('not_detected');
  });

  it('knows nothing when the catalog answers a server error', async () => {
    const { mcpServerCard } = await site({ [CATALOG]: 503 });
    expect(mcpServerCard.status).toBe('unknown');
  });

  it('asks a site without a card once for the catalog, and does not follow its links', async () => {
    await site({ [CATALOG]: aiCatalog(MCP_CATALOG_ENTRY) });
    await analyzeAgentReadiness('https://example.com/other', HTML);
    expect(asked('ai-catalog')).toEqual([CATALOG]);
    expect(asked('/mcp')).toEqual(OLD_MCP);
  });

  it('names only the address of today in the advice', async () => {
    const { mcpServerCard } = await site({});
    expect(mcpServerCard.status).toBe('not_detected');
    expect(mcpServerCard.message).toContain(CATALOG);
    expect(mcpServerCard.message).not.toContain('/.well-known/mcp');
  });
});

describe('Agent Skills index', () => {
  it('passes with the index of version 0.2.0 of the draft', async () => {
    const { agentSkillsIndex } = await site({ [SKILLS]: SKILLS_INDEX });
    expect(agentSkillsIndex).toMatchObject({
      status: 'detected',
      details: { path: SKILLS, skillCount: 1 },
    });
  });

  it('still passes with the index at the older address, and does not ask for the new one', async () => {
    const { agentSkillsIndex } = await site({ [OLD_SKILLS]: OLD_SKILLS_INDEX });
    expect(agentSkillsIndex).toMatchObject({ status: 'detected', details: { path: OLD_SKILLS } });
    expect(asked('skills')).toEqual([OLD_SKILLS]);
  });

  it('does not pass with an index without skills, or with the home page', async () => {
    const empty = await site({ [SKILLS]: { ...SKILLS_INDEX, skills: [] } });
    expect(empty.agentSkillsIndex.status).toBe('not_detected');
    hostCache.clear();
    const home = await site({ [SKILLS]: HTML }, 'text/html');
    expect(home.agentSkillsIndex.status).toBe('not_detected');
  });

  it('knows nothing when the new address answers a server error', async () => {
    const { agentSkillsIndex } = await site({ [SKILLS]: 503 });
    expect(agentSkillsIndex.status).toBe('unknown');
  });

  it('asks a site without an index once for each address', async () => {
    await site({});
    await analyzeAgentReadiness('https://example.com/other', HTML);
    expect(asked('skills')).toEqual([OLD_SKILLS, SKILLS]);
  });

  it('names only the address of today in the advice', async () => {
    const { agentSkillsIndex } = await site({});
    expect(agentSkillsIndex.message).toContain(SKILLS);
    expect(agentSkillsIndex.message).not.toContain(OLD_SKILLS);
  });
});

describe('webMCP names in an inline script', () => {
  const withScript = (code: string) => {
    mockFetch.mockImplementation(async () => new Response('', { status: 404 }));
    return analyzeAgentReadiness(
      'https://example.com/page',
      `<body><script>${code}</script></body>`,
    );
  };

  it.each([
    ['the draft of today', 'await window.toolManager.registerTool({ name: "search" });'],
    ['the draft of today', 'window.toolManager?.waitForToolsUntil(ready);'],
    ['the Chrome guide', 'await document.modelContext.registerTool({ name: "search" });'],
    ['the Chrome guide', 'document.modelContext?.registerTool({ name: "search" });'],
    ['the older draft', 'navigator.modelContext.registerTool({ name: "search" });'],
  ])('finds the name of %s: %s', async (_, code) => {
    expect((await withScript(code)).webmcp.status).toBe('detected');
  });

  // `toolManager` is also a usual name for an object of the site itself.
  it.each([
    'this.toolManager.registerTool(new PenTool());',
    'const toolManager = new ToolManager(); toolManager.registerTool(pen);',
    'window.toolManager.select("pen");',
    'editor.window.toolManagerFactory.registerTool(pen);',
  ])('does not take an object of the site for webMCP: %s', async (code) => {
    expect((await withScript(code)).webmcp.status).toBe('not_detected');
  });

  it('names the names of today in the advice', async () => {
    const { message } = (await withScript('')).webmcp;
    expect(message).toContain('document.modelContext');
    expect(message).toContain('window.toolManager');
    expect(message).not.toContain('navigator.modelContext');
  });
});

describe('the examples in the help center', () => {
  const unescape = (html: string) => html.replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const examples = (slug: string) => {
    const { content } = agentReadinessArticles.find((article) => article.slug === slug)!;
    return [...content.matchAll(/<pre><code>([^]*?)<\/code><\/pre>/g)].map(([, code]) =>
      unescape(code),
    );
  };

  it('pass the check that they explain', async () => {
    const [card, catalog] = examples('mcp-server-cards-explained').map((code) =>
      code.startsWith('{') ? JSON.parse(code) : null,
    );
    const index = JSON.parse(examples('agent-skills-for-websites').at(-1)!);
    const [script] = examples('what-is-webmcp');

    const files: Record<string, unknown> = { [CATALOG]: catalog, [SKILLS]: index };
    expect((await site(files)).mcpServerCard.status).toBe('detected');
    expect((await site(files)).agentSkillsIndex.status).toBe('detected');
    expect((await analyzeAgentReadiness('https://example.com/', script)).webmcp.status).toBe(
      'detected',
    );
    hostCache.clear();
    expect((await site({ [OLD_MCP[0]]: card })).mcpServerCard.status).toBe('detected');
  });
});
