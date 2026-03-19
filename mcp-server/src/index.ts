#!/usr/bin/env node
/**
 * GenReady MCP Server — stdio transport for local MCP clients.
 *
 * Configuration via environment variables:
 *   GENREADY_API_KEY  — required, your GenReady API key
 *   GENREADY_API_URL  — optional, defaults to https://genready.ai/api/v1
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { GenReadyClient } from "./api-client.js";
import { registerTools } from "./tools.js";

const API_KEY = process.env.GENREADY_API_KEY;
const API_URL = process.env.GENREADY_API_URL || "https://genready.ai/api/v1";

if (!API_KEY) {
  console.error("Error: GENREADY_API_KEY environment variable is required.");
  console.error("Get your API key at https://genready.ai/settings/api");
  process.exit(1);
}

const server = new McpServer({
  name: "genready",
  version: "1.0.0",
});

const client = new GenReadyClient(API_KEY, API_URL);
registerTools(server, client);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
