# GenReady for Claude

Make your website readable and citable by AI search engines (ChatGPT, Perplexity, Google AI Overviews, Claude) and usable by AI agents. Scan it, fix what the scan finds in your repo, and check on the live site that the fixes worked.

GenReady looks at crawler access, `robots.txt`, `llms.txt`, structured data, content, and agent standards such as MCP. This plugin connects Claude to GenReady and teaches Claude the workflow.

## What is in it

| Piece                        | What it does                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skill `genready-fix-loop`    | Scans a URL, applies the safe fixes in your repo, asks you to deploy, then verifies each fix on the live site. Judgement calls are proposed, not applied. |
| Skill `audit-ai-readiness`   | Reports scores and the top fixes. It never edits files.                                                                                                   |
| Skill `scan-whole-site`      | Scans a whole site and reads the ranked fix plan. It asks before it starts the scan of the week.                                                          |
| Skill `weekly-ai-visibility` | Reads how often AI answers name your site and which AI bots it refuses, then suggests what to write next. It asks before it makes a plan.                 |
| Commands                     | `/genready:fix`, `/genready:scan`, `/genready:site`, `/genready:week`                                                                                     |
| Connector                    | The hosted GenReady MCP server                                                                                                                            |

## Start

Find GenReady in the plugin directory of Claude and connect it to your GenReady account. A free account can scan pages and read the fix list. The check of a fix on the live site, the fix files, the site scan and the AI visibility results need a Pro or Agency plan. The [guide](https://genready.ai/docs/mcp) has the steps for each app.

## Use

Open your site's repository and say what you want:

> Make my site AI-ready.

> Scan example.com and fix what you can in this repo.

> How ready is example.com for AI search? Do not change any files.

> Scan my whole site and show the fixes that repeat across pages.

> How often do AI answers name my site, and what should I write next?

Claude scans the live site once, fixes what has one right answer (robots.txt, llms.txt, structured data, meta directives, headings, alt text), asks you to deploy, then verifies each fix on the live site (Pro and Agency). Writing changes and anything outside the repository are proposed, not applied.

## Credits and plans

| Call                                                          | Cost                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `analyze_website`                                             | One credit per page scan                                                                 |
| `get_findings`, `get_fix_plan`, `list_domains`                | No credits                                                                               |
| `get_artifact`, `verify_findings`                             | No credits. Pro and Agency                                                               |
| `start_site_analysis`                                         | No credits. Pro and Agency, one scan a week for each site. The plan sets the most pages. |
| `get_ai_visibility`, `get_ai_bot_visits`, `get_content_ideas` | No credits. Pro and Agency                                                               |
| `create_content_plan`                                         | No credits. Pro and Agency, 4 plans a month for each site                                |

On the Free plan, Claude asks before it scans a page again, because a new scan uses one credit. See [plans and limits](https://genready.ai/pricing).

## Data

The plugin sends the URLs you ask Claude to scan, and your decisions about findings, to your GenReady account at genready.ai. GenReady fetches the public pages at those URLs. The plugin stores nothing itself and sends no repository files. Claude reads your files locally to apply fixes. See the [privacy policy](https://genready.ai/privacy).

## Links

- [Guide](https://genready.ai/docs/mcp)
- [Support](https://genready.ai/support)
- [Issues](https://github.com/odb366/genready-claude-plugin/issues)
- [MCP server for other clients](https://github.com/genready/genready-mcp-server)

## License

MIT
