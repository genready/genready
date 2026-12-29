# Run your own copy of GenReady

You need [Docker](install.md#install-docker), installed and running, with Docker Compose 2.24 or newer. Then run one command.

macOS and Linux:

```bash
mkdir -p genready && cd genready && curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml && docker compose up -d --wait --wait-timeout 300
```

Windows (PowerShell):

```powershell
mkdir genready; cd genready; curl.exe -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml; docker compose up -d --wait --wait-timeout 300
```

When the command ends without an error, open http://localhost:3030. You see a form for your account.

You do not need an API key. A scan without a key gives you a real report.

## Pages of this guide

| Your question                                            | Page                                        |
| -------------------------------------------------------- | ------------------------------------------- |
| How do I install GenReady on my computer?                | [Install](install.md)                       |
| It runs. What do I do first?                             | [First steps](first-steps.md)               |
| Which keys can I add, and what do they do?               | [Keys](keys.md)                             |
| How does my AI agent use my copy?                        | [Connect your agent](connect-your-agent.md) |
| How do I put it on a server, so other people can use it? | [Server](server.md)                         |
| How do I get a new version?                              | [Upgrade](upgrade.md)                       |
| How do I save my data and get it back?                   | [Backup](backup.md)                         |
| Something does not work.                                 | [Fix a problem](problems.md)                |

## What your copy sends out

Your reports, accounts and keys stay in your copy. It sends nothing to us: no statistics, no error reports, no check for updates.

It makes requests to these places only:

- **The sites that you scan.** GenReady opens each page in a browser, so files that the page loads from other sites are loaded too.
- **The services that you set up with a key.** For example, with a Gemini key, text from the pages you scan goes to Google. [Keys](keys.md) lists all services.
- **The page that a content plan is about.** GenReady reads it when you make the plan, and once a week after you mark the plan as done. This needs the keys for AI visibility.
- **Lists of the IP addresses of AI bots.** The companies that run the bots publish them. GenReady reads them only when you connect Cloudflare.
- **Your webhooks,** if you make some.
- **The web address of an AI app** that connects to your copy without an API key (OAuth).

Docker downloads the images from GitHub and Docker Hub when you install or upgrade.

### What a scanned site sees

The requests come from your own IP address. The name of the crawler is `GenReadyBot-SelfHosted`. A check of a page also does this:

- It sends requests with the names of three AI bots (OAI-SearchBot, ChatGPT-User and PerplexityBot), to see if the firewall of the site lets them in.
- If the site refuses GenReady, the check ends without a report. Only for a site that you added to your sites, GenReady asks one more time with the name of a desktop browser.

A scan of a whole site follows the `robots.txt` of the site. A check of one page does not. [About the GenReady crawler](https://genready.ai/bot) has all details, in the part "Copies that other people run".

## Questions and errors

Look in [Fix a problem](problems.md) first. If your error is not there, [open an issue](https://github.com/genready/genready/issues) and add the output of this command. It has no passwords or keys:

```bash
docker compose exec app node dist/cli.js doctor
```
