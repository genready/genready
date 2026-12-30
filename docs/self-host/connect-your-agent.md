# Connect your AI agent

With Claude Code, run this command. Put your own key in place of `gr_live_YOUR_API_KEY`:

```bash
claude mcp add --transport http genready http://localhost:3030/mcp --header "Authorization: Bearer gr_live_YOUR_API_KEY"
```

Your agent can then scan pages, read the reports and check its own fixes. It uses MCP, a standard way for agents to use other programs. The address of your copy is `http://localhost:3030/mcp`. If you use another port or your own domain, change the first part.

> **What we tested:** Claude Code with a self-hosted copy on Windows: it connected, scanned a page and showed the list of fixes. Our automatic test also calls `/mcp` of a copy directly. We did not yet test Cursor or Claude Desktop with a copy. Their settings below follow the documentation of these programs, read on 26 December 2026. If a setting is wrong, [tell us](https://github.com/genready/genready/issues).

## Make an API key

1. Open http://localhost:3030/api-keys. You also find this page in the app: click "Account" in the menu, then "API keys".
2. Click "Create API key" and enter a name, for example `my agent`.
3. Leave "Limit to one site" on "All sites". A key for one site does not work with `/mcp`.
4. Choose the permissions. The ones for pages and reports are on. For a whole site, also turn on "Read site data" and "Start site scans".
5. Click "Create Key" and copy the key. GenReady shows it only once.

The key starts with `gr_live_`. Everyone who has it can use your copy as you, so keep it out of files that you share.

## Claude Code

Run the command from the top of this page. It adds GenReady to the project in the current folder. To have it in all your projects, use this command:

```bash
claude mcp add --transport http --scope user genready http://localhost:3030/mcp --header "Authorization: Bearer gr_live_YOUR_API_KEY"
```

Check the connection:

```bash
claude mcp list
```

You see `genready` and "Connected". To remove it, run `claude mcp remove genready`.

## Cursor

Write this into the file `~/.cursor/mcp.json`. For one project only, use `.cursor/mcp.json` in the folder of the project:

```json
{
  "mcpServers": {
    "genready": {
      "url": "http://localhost:3030/mcp",
      "headers": {
        "Authorization": "Bearer gr_live_YOUR_API_KEY"
      }
    }
  }
}
```

If the file already has other servers, add only the part `"genready"`. Do not commit a file with your key to git. You can write `${env:GENREADY_API_KEY}` in place of the key and set that variable on your computer.

If Cursor does not show the tools of GenReady, open the "Output" panel and choose "MCP Logs".

## Claude Desktop

You need [Node.js](https://nodejs.org/) 18 or newer, because Claude Desktop reaches your copy through a small program that runs on your computer. A "custom connector" does not work with `localhost`: it connects from the servers of Anthropic, and they cannot reach your computer.

1. In Claude Desktop, open "Settings", then "Developer", and click "Edit Config". This opens the folder of the file `claude_desktop_config.json`:
   - macOS: `~/Library/Application Support/Claude/`
   - Windows: `%APPDATA%\Claude\`
2. Write this into the file:

   ```json
   {
     "mcpServers": {
       "genready": {
         "command": "npx",
         "args": ["-y", "@genready/mcp-server"],
         "env": {
           "GENREADY_API_KEY": "gr_live_YOUR_API_KEY",
           "GENREADY_MCP_URL": "http://localhost:3030/mcp"
         }
       }
     }
   }
   ```

3. Quit Claude Desktop completely and open it again.

Keep the line `GENREADY_MCP_URL`. Without it, the program connects to GenReady Cloud and not to your copy. For a copy on a server, use its `https://` address, because the program accepts `http://` only for your own computer.

## Try it

Ask your agent:

```text
Scan https://example.com with GenReady and tell me the three most important fixes.
```

The scan also appears on your dashboard. The page http://localhost:3030/docs/mcp in your copy lists all tools.

## If it does not work

First test the key without the agent. On macOS and Linux:

```bash
curl -s http://localhost:3030/mcp \
  -H "Authorization: Bearer gr_live_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

- You see a long line with names such as `analyze_website`: your copy and the key work. Check the settings of the agent.
- You see "That credential is not valid for this server." or "Authorization required.": the key is wrong, or it was deleted. Make a new one.
- You see nothing: GenReady does not run, or the port is different.

An agent that runs in the cloud, and not on your computer, cannot reach `localhost`. Put your copy on a [server](server.md) for that.
