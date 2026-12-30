# Publishing

This folder is the source of the public plugin repo
<https://github.com/odb366/genready-claude-plugin>. People install it in Claude Code with:

```
/plugin marketplace add odb366/genready-claude-plugin
/plugin install genready@genready
```

The same repo is submitted to Anthropic's directory as a **Plugin bundle** at
<https://claude.ai/directory/manage>. The MCP server it points to is listed there
as a separate **MCP connector**, with the same URL.

Claude Code installs a plugin from a repo of its own, so this folder has a copy
there. After a change here (`server/tests/mcpPrompts.test.ts` checks the skill text):

1. Raise `version` in `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`.
2. Copy every file in this folder except this one to the public repo, then commit and push there.
3. Run `claude plugin validate .` in the public repo.
4. The directory follows the default branch. It scans each new commit, and a
   reviewer may hold a version. Check the Versions tab in the portal.

Rules from the directory's checklist that this plugin follows:

- `.mcp.json` points at the remote HTTPS URL. No `npx` launcher, no secrets, no
  header that reads a key from the user's environment.
- Only text files and the icon. No other binary files, no `bin/` folder.
- Never move, change or add a picture, and name none in a text or in `plugin.json`. The
  directory refuses the update (2.0.5). It finds the icon at `.claude-plugin/icon.png` itself.
- No commands, settings, keys or variables in any text. `server/tests/claudePluginText.test.ts`
  has the patterns. Add one when the directory names a new text.
- A README of 40 or more words that says what data the plugin sends.
- Skill text describes what the plugin does. It does not tell Claude to promote
  GenReady.
