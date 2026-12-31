# @genready/mcp-server

Connect [GenReady](https://genready.ai) to your AI assistant or coding agent. Scan any page for readiness to be cited by AI search engines and used by AI agents, then hand the fix checklist straight to your agent.

## 1. Get an API key

Create one at [genready.ai/api-keys](https://genready.ai/api-keys). To read site-wide fix plans, enable **Read site data** (`domain:read`) when you create it.

## 2. Connect

### Remote (recommended, nothing to install)

Any client that supports remote MCP servers over Streamable HTTP can connect directly:

- URL: `https://genready.ai/mcp`
- Header: `Authorization: Bearer gr_live_your_key_here`

Claude Code:

```bash
claude mcp add --transport http genready https://genready.ai/mcp \
  --header "Authorization: Bearer gr_live_your_key_here"
```

Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "genready": {
      "url": "https://genready.ai/mcp",
      "headers": { "Authorization": "Bearer gr_live_your_key_here" }
    }
  }
}
```

### Local command (stdio)

For clients that only launch local commands, such as Claude Desktop:

```json
{
  "mcpServers": {
    "genready": {
      "command": "npx",
      "args": ["-y", "@genready/mcp-server"],
      "env": { "GENREADY_API_KEY": "gr_live_your_key_here" }
    }
  }
}
```

This package forwards to the hosted endpoint, so both options expose the same tools.

## 3. Ask

> Scan https://example.com for AI readiness and fix what you can in this repo.

## Tools

| Tool                  | What it does                                                                                  | Credits    |
| --------------------- | --------------------------------------------------------------------------------------------- | ---------- |
| `analyze_website`     | Scan a URL. Returns scores and the fix checklist. `scope`: `full`, `content`, `crawlability`. | 1 per scan |
| `get_report`          | Read a stored report by ID, including its fix checklist.                                      | Free       |
| `check_status`        | Progress of a scan that did not finish, or was started with `wait: false`.                    | Free       |
| `list_reports`        | Your past reports, with filters for URL and status.                                           | Free       |
| `get_findings`        | The fix list for a page or a site, with stable ids.                                           | Free       |
| `verify_findings`     | Re-check findings against the live site after you deploy a fix (Pro and Agency).              | Free       |
| `update_finding`      | Record that a finding is fixed, pending, or ignored.                                          | Free       |
| `get_artifact`        | Generate a `robots.txt`, `llms.txt` or JSON-LD file that fixes a finding (Pro and Agency).    | Free       |
| `start_site_analysis` | Scan a whole site, once a week for each site. Pro and Agency (needs `site:analyze`).          | Free       |
| `get_usage`           | Plan, credits used and remaining.                                                             | Free       |
| `list_domains`        | Your monitored domains (needs `domain:read`).                                                 | Free       |
| `get_fix_plan`        | Ranked site-wide fixes from a domain's latest site analysis (needs `domain:read`).            | Free       |
| `get_ai_visibility`   | How often AI answers name and cite a site. Pro and Agency (needs `domain:read`).              | Free       |
| `get_content_ideas`   | Places where a site is missing from AI answers. Pro and Agency (needs `domain:read`).         | Free       |
| `get_content_plan`    | Read one content plan of a site. Pro and Agency (needs `domain:read`).                        | Free       |
| `create_content_plan` | Make a plan for one place, 4 a month for each site. Pro and Agency (needs `content:write`).   | Free       |
| `update_content_plan` | Mark a plan done or dismiss it. Pro and Agency (needs `content:write`).                       | Free       |
| `get_ai_bot_visits`   | AI bots that visited a site or were refused. Pro and Agency (needs `domain:read`).            | Free       |

The fix list of a page is included on every plan. The table says which tools need a paid plan.

## Environment variables (stdio)

| Variable           | Required | Description                                             |
| ------------------ | -------- | ------------------------------------------------------- |
| `GENREADY_API_KEY` | Yes      | Your API key (starts with `gr_live_`)                   |
| `GENREADY_MCP_URL` | No       | Hosted MCP endpoint (default `https://genready.ai/mcp`) |

## Links

- [MCP docs](https://genready.ai/docs/mcp)
- [REST API docs](https://genready.ai/docs/api)

## Support and contributing

- Found a bug or a wrong tool description? [Open an issue](https://github.com/genready/genready-mcp-server/issues/new). Include the tool name, what you asked, and the error text.
- Questions about your account or plan: [genready.ai/support](https://genready.ai/support).
- This repository is a published copy of the MCP server that lives in the GenReady monorepo. See [CONTRIBUTING.md](https://github.com/genready/genready-mcp-server/blob/main/CONTRIBUTING.md) before you open a pull request.
