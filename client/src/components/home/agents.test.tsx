import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { renderToString } from 'react-dom/server';
import { Router } from 'wouter';
import { AGENTS } from '@/lib/agents';
import { AgentsSection, AgentStrip } from './agents';

const $ = load(
  renderToString(
    <Router ssrPath="/">
      <AgentStrip />
      <AgentsSection />
    </Router>,
  ),
);
const squash = (value: string) => value.replace(/\s+/g, ' ').trim();
const strip = $('section[aria-label="AI agents"]');
const part = $('section[aria-labelledby="agents"]');

describe('the AI agents on the home page', () => {
  it('names the three agents in both parts, and says that others work too', () => {
    expect(AGENTS.map((agent) => agent.name)).toEqual(['ChatGPT', 'Claude', 'Hermes']);
    for (const { name } of AGENTS) {
      expect(strip.text()).toContain(name);
      expect(part.find('h3').text()).toContain(name);
    }
    expect(strip.text()).toContain('and others');
    expect(part.text()).toContain('Works with any agent that supports MCP');
    expect($.html()).not.toMatch(/all agents|every agent/i);
  });

  it('leads from the line below the hero to the part with the details', () => {
    expect(strip.find('a').attr('href')).toBe('#agents');
    expect(part.find('h2').attr('id')).toBe('agents');
    expect(squash(part.find('h2').text())).toBe('Ask your AI agent to make your site AI-ready');
  });

  it('says what an agent gets on the Free plan', () => {
    expect(squash(part.text())).toContain(
      'The check of a fix on your live site needs a paid plan.',
    );
  });

  it('shows the exact command or address for each agent', () => {
    const code = part
      .find('pre')
      .toArray()
      .map((el) => $(el).text());
    expect(code).toEqual([
      'https://genready.ai/mcp',
      '/plugin marketplace add odb366/genready-claude-plugin\n/plugin install genready@genready',
      'hermes mcp add genready --url https://genready.ai/mcp --auth oauth',
    ]);
  });

  it('links the Claude entry to our listing in the Claude directory', () => {
    const link = part.find('a[href="https://claude.ai/directory/genready"]');
    expect(link).toHaveLength(1);
    expect(link.closest('div').find('h3').text()).toBe('Claude');
  });

  it('marks the conversation as an example, and claims no test', () => {
    expect(part.text()).toContain('Example conversation with made-up numbers');
    expect(part.text()).not.toMatch(/tested|works with hermes/i);
    expect(part.find('a[href="/docs/mcp"]').length).toBeGreaterThan(0);
  });
});
