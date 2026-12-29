import { BASE_URL } from '@shared/pageMeta';

const MCP_URL = `${BASE_URL}/mcp`;

/** The AI agents that the public pages name. Any other agent with MCP can connect too. */
export interface Agent {
  name: 'ChatGPT' | 'Claude' | 'Hermes';
  how: string;
  code: string;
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
  },
  {
    name: 'Hermes',
    how: 'Run this command, then sign in to GenReady.',
    code: `hermes mcp add genready --url ${MCP_URL} --auth oauth`,
  },
];
