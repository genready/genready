# Security policy

## Report a vulnerability

Please do not open a public issue for a security problem.

- Preferred: use **Report a vulnerability** on the repository's Security tab
  (GitHub private vulnerability reporting).
- Or email **support@genready.ai** with the subject "Security".

Include what you found, the steps to reproduce it, and the impact you
expect. A proof of concept helps. We reply within 3 business days and keep
you updated until the fix ships. Tell us if you want credit in the release
notes.

## Scope

In scope:

- The code in this repository: the server, the web app, the MCP server
  (`mcp-server/`) and the integrations (`integrations/`).
- The hosted service at https://genready.ai.

Out of scope:

- Volumetric denial of service, spam, and social engineering.
- Reports from automated scanners without a working impact.
- Missing best-practice headers without a concrete attack.
- Third-party services we use (report those to the vendor).

## Testing rules

- Test only against accounts and sites you own.
- Do not access, change or delete other users' data. If you reach it by
  accident, stop and tell us.
- Keep the request rate low. The hosted service runs on a single server.
- Give us a reasonable time to fix the issue before you publish it. We aim
  for 90 days or less.

We will not take legal action against research that follows these rules.

## Supported versions

We fix security problems in the newest release. Older releases get no fixes,
so please [upgrade](./docs/self-host/upgrade.md). The hosted service at
genready.ai always runs the latest `main`.
