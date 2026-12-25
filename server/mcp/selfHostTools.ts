/**
 * The tools of a self-hosted copy, which has no plans and no credits. The cloud
 * registers its tools on the server as it is.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { withoutPlanSentences } from '@shared/planSentences';
import { PLANS } from '@shared/plans';
import { isSelfHosted } from '../selfHost/mode';

export interface ToolConfig {
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

const PAGES = PLANS.selfhost.siteAnalysisPageCap.toLocaleString('en-US');

/** Whole texts, for the tools whose text in the cloud is about its limits. */
const COPY_TOOLS: Record<string, ToolConfig> = {
  start_site_analysis: {
    description: `Start a site-wide analysis and let it pick its own pages: the homepage first, then the sections covering the most pages, since a template problem there repeats across the site. There is no limit on the number of analyses. One analysis scans up to ${PAGES} pages. Returns immediately. Over an API key it requires the Start site analyses (site:analyze) scope.`,
  },
  get_usage: {
    title: 'Check usage',
    description:
      'Check how many reports and API calls the account made this month. This server has no monthly limit.',
  },
};

function ownConfig(name: string, config: ToolConfig): ToolConfig {
  const description = withoutPlanSentences(config.description ?? '');
  return { ...config, description, ...COPY_TOOLS[name] };
}

/** The server to register the tools on. In a copy each tool gets the texts of a copy. */
export function withOwnToolTexts(server: McpServer): McpServer {
  if (!isSelfHosted()) return server;
  const register = server.registerTool.bind(server) as (
    name: string,
    config: ToolConfig,
    run: unknown,
  ) => unknown;
  return Object.create(server, {
    registerTool: {
      value: (name: string, config: ToolConfig, run: unknown) =>
        register(name, ownConfig(name, config), run),
    },
  }) as McpServer;
}
