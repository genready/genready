import { inCloud } from '@/lib/self-host';
import { BASE_URL } from '@shared/pageMeta';

const MCP_URL = `${BASE_URL}/mcp`;

/** Our listing. It connects to genready.ai, so a self-hosted copy does not show it. */
export const [CLAUDE_LISTING] = inCloud('https://claude.ai/directory/genready');

/** The AI agents that the public pages name. Any other agent with MCP can connect too. */
export interface Agent {
  name: 'ChatGPT' | 'Claude' | 'Hermes';
  how: string;
  code: string;
  listing?: string;
}

export const AGENTS: readonly Agent[] = [
  {
    name: 'ChatGPT',
    how: 'Add this server address as a plugin, then sign in to GenReady.',
    code: MCP_URL,
  },
  {
    name: 'Claude',
    how: 'Add the same address as a connector. In Claude Code, install our plugin.',
    code: '/plugin marketplace add odb366/genready-claude-plugin\n/plugin install genready@genready',
    listing: CLAUDE_LISTING,
  },
  {
    name: 'Hermes',
    how: 'Run this command, then sign in to GenReady.',
    code: `hermes mcp add genready --url ${MCP_URL} --auth oauth`,
  },
];
