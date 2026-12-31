/** Which tools agents use: the name, the result and the duration of each call. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerEvent } from '@shared/analyticsEvents';

export const MCP_TOOL_EVENT = 'mcp_tool_call' satisfies ServerEvent;

/** All that is kept of a call. Never add its input or its answer: they hold addresses of customers. */
export interface ToolCall {
  tool: string;
  ok: boolean;
  ms: number;
}

type RunTool = (...args: unknown[]) => unknown;

/**
 * The server to register the tools on. Each tool then reports its calls to
 * `record`. A call that the MCP library refuses before the tool runs (unknown
 * tool, wrong input) is not reported.
 */
export function withToolTracking(server: McpServer, record: (call: ToolCall) => void): McpServer {
  const register = server.registerTool.bind(server) as (
    name: string,
    config: unknown,
    run: RunTool,
  ) => unknown;

  const report = (tool: string, startedAt: number, ok: boolean) => {
    try {
      record({ tool, ok, ms: Math.round(performance.now() - startedAt) });
    } catch (err) {
      // The agent gets its answer in any case.
      console.error('[MCP] Could not record a tool call:', (err as Error)?.message);
    }
  };

  const tracked =
    (tool: string, run: RunTool): RunTool =>
    async (...args) => {
      const startedAt = performance.now();
      let answer: unknown;
      try {
        answer = await run(...args);
      } catch (err) {
        report(tool, startedAt, false);
        throw err;
      }
      report(tool, startedAt, (answer as { isError?: boolean } | undefined)?.isError !== true);
      return answer;
    };

  return Object.create(server, {
    registerTool: {
      value: (name: string, config: unknown, run: RunTool) =>
        register(name, config, tracked(name, run)),
    },
  }) as McpServer;
}
