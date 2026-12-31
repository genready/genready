# GenReady

GenReady scans a web page and finds things that can stop AI search engines like ChatGPT and Perplexity from reading or quoting it. The report tells you what to fix.

## Quick start (self-hosted)

These steps install your own copy of GenReady on your computer. The [install guide](docs/self-host/install.md) explains each step for macOS, Windows and Linux. To look first without installing anything, scan a page on [genready.ai](https://genready.ai).

You need [Docker](docs/self-host/install.md#install-docker), installed and running, with Docker Compose 2.24 or newer (`docker compose version` shows it). You do not need an API key. Open a terminal and run one command.

macOS and Linux:

<!-- test: quick-start -->

```bash
mkdir -p genready && cd genready && curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml && docker compose up -d --wait --wait-timeout 300
```

Windows (PowerShell):

```powershell
mkdir genready; cd genready; curl.exe -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml; docker compose up -d --wait --wait-timeout 300
```

If `docker` is not found, [install Docker](docs/self-host/install.md#install-docker), open a new terminal and run the command again. If you see "failed to connect to the docker API", open Docker Desktop, wait until it says that the engine runs, and try again. On Linux, put `sudo` before `docker` if you see "permission denied".

The first start downloads about 630 MB. In our test with a fast connection, the command took less than one minute. With a slow one, it takes longer. When the command is finished, open http://localhost:3030, create your account (it exists only in your copy), and scan a public page.

Next: [add a free Gemini key](docs/self-host/install.md#add-a-free-gemini-key), [stop or remove GenReady](docs/self-host/install.md#stop-or-remove-genready), or [fix a problem](docs/self-host/install.md#if-something-does-not-work).

<img src="docs/images/report.png" width="700" alt="The Fixes page of a GenReady report for genready.ai/pricing. It lists five fixes with medium priority and one with low priority, for example a missing image in the Product markup and a heading level that is skipped.">

This is the list of fixes for our own pricing page, made on GenReady Cloud.

The report answers these questions:

- Can AI search bots reach the page, or does `robots.txt` or a firewall stop them?
- Which text do they get? Many bots do not run JavaScript, so a part of the page can be missing for them.
- Is the content easy to cite? GenReady looks at the sources, the structure, the dates and the author.
- Can AI agents use the site? There are 8 checks for this, for example MCP and Markdown.

At the end is a list of what to change, sorted from "Critical" to "Low".

## What you can do next

- [Read your first report](docs/self-host/first-steps.md#read-the-report) and fix the "Critical" items first.
- [Scan a whole site](docs/self-host/first-steps.md#scan-a-whole-site) and see the problems that repeat on many pages.
- [Check a page every week](docs/self-host/first-steps.md#check-a-page-every-week).
- [Put GenReady on a server](docs/self-host/server.md) with your own domain, so other people can use it too. Each person has their own sites and reports.
- [Back up your data](docs/self-host/backup.md) and [get a new version](docs/self-host/upgrade.md).

All pages are in the [self-host guide](docs/self-host/README.md).

Version 0.1 is our first public release. Things can still change between versions, so make a backup before you upgrade.

## Your own copy or GenReady Cloud

[GenReady Cloud](https://genready.ai) is the same app, and we run it for you.

|          | Your own copy                                                                                                                         | GenReady Cloud                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Start    | Install Docker, then run the command above                                                                                            | Nothing to install                                                                                |
| Features | All features of the Pro plan. Some need a key                                                                                         | By plan. Agency adds team seats, client logins, client reports and PDF reports with your own logo |
| Limits   | No limit for sites, scans or API calls. [Some fixed limits](docs/self-host/install.md) stay, for example 5,000 pages in one site scan | By plan, see [the limits](https://genready.ai/pricing#fair-use)                                   |
| Data     | Stays with you. [What your copy sends out](docs/self-host/README.md#what-your-copy-sends-out)                                         | On our servers. See the [privacy policy](https://genready.ai/privacy)                             |
| Keys     | Your own, and all are optional                                                                                                        | Not needed                                                                                        |
| Updates  | You [run one command](docs/self-host/upgrade.md)                                                                                      | We do them                                                                                        |
| Help     | [GitHub Discussions](https://github.com/genready/genready/discussions) and issues                                                     | Email, on the paid plans                                                                          |

To see a report before you install anything, scan a page on [genready.ai](https://genready.ai). You need no account for that, also not for the list of fixes.

## Keys

GenReady works without a key. A key adds more features. These three are a good start:

| Key                                                            | Cost                                 | What it adds                                                     |
| -------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| [Google Gemini](docs/self-host/keys.md#gemini)                 | Free plan                            | A description of each page, written by AI, and better page types |
| [Google Search Console](docs/self-host/keys.md#search-console) | Free                                 | The clicks and impressions of your sites in Google Search        |
| [cloro](docs/self-host/keys.md#ai-visibility)                  | Free for about 12 prompts, then paid | Checks if ChatGPT, Gemini and Google AI name your site           |

[Keys](docs/self-host/keys.md) has the steps for these and all other services. With a key, GenReady sends data to that service. For example, Google gets text from the pages you scan.

## Connect your AI agent

Your AI agent can scan pages, read the reports and check its own fixes. It uses MCP, a standard way for agents to use other programs. Make a key at http://localhost:3030/api-keys, then run this command for Claude Code:

```bash
claude mcp add --transport http genready http://localhost:3030/mcp --header "Authorization: Bearer gr_live_YOUR_API_KEY"
```

[Connect your agent](docs/self-host/connect-your-agent.md) has the settings for Cursor and Claude Desktop, and says what we tested.

## Contribute

Found a bug or have an idea? [Open an issue](https://github.com/genready/genready/issues). For a security problem, follow [SECURITY.md](./SECURITY.md) and do not open an issue.

To work on the code, read [CONTRIBUTING.md](./CONTRIBUTING.md) first. [Development](docs/development.md) shows how the parts fit together. Before we merge your first pull request, you sign the [CLA](./CLA.md).

## License

- The app: [GNU AGPL-3.0](./LICENSE), version 3 only. If you run a changed version as a network service, you must offer its source code to the users of that service.
- The clients in `mcp-server/` and `integrations/`: MIT.
- The agency features in `server/ee/`, `client/src/ee/` and `shared/ee/` (team seats, clients, client logins and client reports): [GenReady Agency Features License](./server/ee/LICENSE). You can read, change and test that code, but it is not open source. Production use needs a written agreement with us: support@genready.ai.

The agency features are off in your own copy. With them off, you may always change and run GenReady, also in production and also commercially. [LICENSING.md](./LICENSING.md) has the details.

These licenses do not cover the GenReady name and logo, so a fork or a service that you offer to others needs its own name. See [TRADEMARK.md](./TRADEMARK.md).

Copyright (c) 2026 Super Easy EOOD (Супер Изи ЕООД), Bulgaria.
