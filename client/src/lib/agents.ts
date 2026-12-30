import { inCloud } from '@/lib/self-host';
import { BASE_URL } from '@shared/pageMeta';

const MCP_URL = `${BASE_URL}/mcp`;

/**
 * Our two listings in the Claude directory: the connector, and the plugin with the connector and
 * three skills. Both connect to genready.ai, so a self-hosted copy does not show them.
 */
export const [CLAUDE_CONNECTOR] = inCloud('https://claude.ai/directory/genready');
export const [CLAUDE_PLUGIN] = inCloud(
  'https://claude.ai/customize/plugins/id/42bccf43-c376-4481-b6b0-b14aefab52b6%40anthropic-plugin-directory?via=directory',
);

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
    how: 'Add our plugin from the Claude directory. In Claude Code, you can also run these commands.',
    code: '/plugin marketplace add odb366/genready-claude-plugin\n/plugin install genready@genready',
    listing: CLAUDE_PLUGIN,
  },
  {
    name: 'Hermes',
    how: 'Run this command, then sign in to GenReady.',
    code: `hermes mcp add genready --url ${MCP_URL} --auth oauth`,
  },
];
