# Publishing

This folder is the source of the public plugin repo
<https://github.com/odb366/genready-claude-plugin>, which users install with:

```
/plugin marketplace add odb366/genready-claude-plugin
/plugin install genready@genready
```

The main repo is private, so the plugin lives in its own public repo. After a
change here (the skill text is checked by `server/tests/mcpPrompts.test.ts`):

1. Raise `version` in `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`.
2. Copy every file in this folder except this one to the public repo, then commit and push there.
3. Run `claude plugin validate .` in the public repo.
