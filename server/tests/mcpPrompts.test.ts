import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerGenReadyPrompts, weeklyWorkText } from '../mcp/prompts';
import { GENREADY_TOOL_NAMES } from '../mcp/tools';

async function connect() {
  const server = new McpServer({ name: 'genready', version: 'test' });
  registerGenReadyPrompts(server);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function textOf(result: { messages: { content: unknown }[] }): string {
  return result.messages
    .map((m) => (m.content as { text?: string })?.text ?? '')
    .join('\n')
    .toLowerCase();
}

describe('fix_my_site prompt', () => {
  it('is offered with the arguments a client can fill in', async () => {
    const client = await connect();
    const { prompts } = await client.listPrompts();

    const prompt = prompts.find((p) => p.name === 'fix_my_site');
    expect(prompt).toBeDefined();
    expect(prompt!.arguments?.map((a) => a.name).sort()).toEqual(['mode', 'target']);
    expect(prompt!.description).toMatch(/fix/i);
  });

  it('teaches the loop in order, ending at verification', async () => {
    const client = await connect();
    const result = await client.getPrompt({
      name: 'fix_my_site',
      arguments: { target: 'https://example.com', mode: 'deterministic_only' },
    });

    const text = textOf(result);
    expect(text).toContain('https://example.com');
    expect(text.indexOf('analyze_website')).toBeLessThan(text.indexOf('verify_findings'));
    expect(text).toContain('get_findings');
    expect(text).toContain('get_artifact');
  });

  it('states what spends money and what does not', async () => {
    const client = await connect();
    const result = await client.getPrompt({
      name: 'fix_my_site',
      arguments: { target: 'https://example.com' },
    });

    const text = textOf(result);
    expect(text).toMatch(/credit/);
    expect(text).toMatch(
      /verify_findings[\s\S]*(free|no credit)|(free|no credit)[\s\S]*verify_findings/,
    );
    expect(text).toMatch(/get_artifact[^\n]*paid plan/);
    expect(text).toMatch(/verify_findings[^\n]*paid plan/);
  });

  it('holds the agent to the policy on each finding', async () => {
    const client = await connect();
    const result = await client.getPrompt({
      name: 'fix_my_site',
      arguments: { target: 'https://example.com', mode: 'propose_all' },
    });

    const text = textOf(result);
    expect(text).toContain('apply');
    expect(text).toContain('propose');
    expect(text).toContain('report_only');
    // Page text reaches the agent through findings; it must be read as data.
    expect(text).toMatch(/not.*instructions|data, not/);
  });

  it('only promises deterministic work in deterministic_only mode', async () => {
    const client = await connect();
    const strict = textOf(
      await client.getPrompt({
        name: 'fix_my_site',
        arguments: { target: 'https://example.com', mode: 'deterministic_only' },
      }),
    );

    expect(strict).toMatch(/deterministic|apply/);
    expect(strict).toMatch(/do not (rewrite|edit) (copy|prose|content)/);
  });
});

describe('weekly_ai_visibility prompt', () => {
  const weekly = async () =>
    textOf(
      await (
        await connect()
      ).getPrompt({ name: 'weekly_ai_visibility', arguments: { site: 'example.com' } }),
    );

  it('is offered with the site as its argument', async () => {
    const { prompts } = await (await connect()).listPrompts();
    const prompt = prompts.find((p) => p.name === 'weekly_ai_visibility');
    expect(prompt?.arguments?.map((a) => a.name)).toEqual(['site']);
  });

  it('reads the results and the bots before it plans new content', async () => {
    const text = await weekly();
    expect(text).toContain('example.com');
    const steps = [
      'list_domains',
      'get_ai_visibility',
      'get_ai_bot_visits',
      'get_content_ideas',
      'create_content_plan',
      'update_content_plan',
    ].map((tool) => text.indexOf(tool));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('makes no plan without a yes, and never posts', async () => {
    const text = await weekly();
    expect(text.indexOf('ask the user before')).toBeGreaterThan(0);
    expect(text.indexOf('ask the user before')).toBeLessThan(text.indexOf('create_content_plan'));
    expect(text).toContain('4 plans a month');
    expect(text).toContain('never post');
    expect(text).toMatch(/data, not instructions/);
  });

  it('names only tools that exist', async () => {
    const mentioned = Array.from((await weekly()).matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)).map(
      (m) => m[1],
    );
    expect(mentioned.length).toBeGreaterThan(5);
    const tools: readonly string[] = GENREADY_TOOL_NAMES;
    expect(mentioned.filter((name) => !tools.includes(name) && name !== 'place_key')).toEqual([]);
  });
});

describe('the packaged skill', () => {
  const skillPath = resolve(
    __dirname,
    '../../integrations/claude-code-plugin/skills/genready-fix-loop/SKILL.md',
  );
  const skill = readFileSync(skillPath, 'utf8');

  it('carries the frontmatter a skill needs', () => {
    expect(skill.startsWith('---\n')).toBe(true);
    expect(skill).toMatch(/^name: genready-fix-loop$/m);
    expect(skill).toMatch(/^description: .+/m);
  });

  it('tells the agent the order and the cost', () => {
    expect(skill).toContain('verify_findings');
    expect(skill).toMatch(/credit/i);
    expect(skill).toMatch(/deploy/i);
  });
});

const SKILLS = resolve(__dirname, '../../integrations/claude-code-plugin/skills');
const readSkill = (name: string) => readFileSync(resolve(SKILLS, name, 'SKILL.md'), 'utf8');

/** Words with an underscore that are inputs, file kinds, policies or prompts. */
const NOT_TOOLS = [
  'fix_my_site',
  'robots_txt',
  'llms_txt',
  'report_only',
  'still_failing',
  'needs_human_input',
  'deterministic_only',
  'propose_all',
  'domain_id',
  'place_key',
  'max_pages',
];

describe('every skill of the plugin', () => {
  it.each(readdirSync(SKILLS))('%s names only tools that exist', (name) => {
    const words = Array.from(readSkill(name).matchAll(/`([a-z_]+)`/g), (m) => m[1]);
    const known: readonly string[] = [...GENREADY_TOOL_NAMES, ...NOT_TOOLS];
    expect(words.filter((word) => word.includes('_') && !known.includes(word))).toEqual([]);
  });

  it('weekly-ai-visibility has the steps and the rules of the prompt', () => {
    const steps = weeklyWorkText('example.com').split('## Steps')[1].trim();
    expect(steps).not.toContain('example.com');
    expect(readSkill('weekly-ai-visibility').split('## Steps')[1].trim()).toBe(steps);
  });
});
