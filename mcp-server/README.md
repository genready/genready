# @genready/mcp-server

MCP server for [GenReady](https://genready.ai) — analyze any website's AI readiness directly from Claude Desktop, Cursor, Windsurf, or any MCP-compatible client.

## Setup

1. Get an API key at [genready.ai/api-keys](https://genready.ai/api-keys)
2. Add to your MCP client config:

```json
{
  "mcpServers": {
    "genready": {
      "command": "npx",
      "args": ["@genready/mcp-server"],
      "env": {
        "GENREADY_API_KEY": "gr_live_your_key_here"
      }
    }
  }
}
```

3. Restart your client and ask: *"Analyze https://example.com for AI readiness"*

## Tools

| Tool | Description |
|------|-------------|
| `analyze_website` | Run an AI readiness analysis. Supports `full`, `content`, or `crawlability` scope. |
| `get_report` | Retrieve a previously generated report by ID. |
| `check_status` | Check progress of a running analysis. |

## Remote SSE

For clients that support remote MCP connections, connect directly without installing anything:

```
https://genready.ai/mcp/sse?apiKey=gr_live_your_key_here
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `GENREADY_API_KEY` | Yes | Your GenReady API key (starts with `gr_live_`) |
| `GENREADY_API_URL` | No | API base URL (default: `https://genready.ai/api/v1`) |

## Links

- [Full MCP docs](https://genready.ai/docs/mcp)
- [REST API docs](https://genready.ai/docs/api)
- [GenReady](https://genready.ai)
