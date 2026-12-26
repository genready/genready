# Run your own copy of GenReady

```bash
mkdir genready
cd genready
curl -fLO https://github.com/genready/genready/releases/latest/download/docker-compose.yml
docker compose up -d --wait --wait-timeout 300
```

You need [Docker](https://docs.docker.com/get-docker/), installed and running. On Windows, type `curl.exe` instead of `curl`. When the last command ends without an error, open http://localhost:3030. You see a form for your account.

You do not need an API key. A scan without a key gives you a real report.

## Pages of this guide

| Your question                              | Page                                        |
| ------------------------------------------ | ------------------------------------------- |
| How do I install GenReady on my computer?  | [Install](install.md)                       |
| It runs. What do I do first?               | [First steps](first-steps.md)               |
| Which keys can I add, and what do they do? | [Keys](keys.md)                             |
| How does my AI agent use my copy?          | [Connect your agent](connect-your-agent.md) |
| How do I put it on a server, for my team?  | [Server](server.md)                         |
| How do I get a new version?                | [Upgrade](upgrade.md)                       |
| How do I save my data and get it back?     | [Backup](backup.md)                         |
| Something does not work.                   | [Fix a problem](problems.md)                |

## What your copy sends out

Your reports, accounts and keys stay in your copy. It sends nothing to us: no statistics, no error reports, no check for updates.

It makes requests to these places only:

- **The sites that you scan.** GenReady opens the page in a browser, so files that the page loads from other sites are loaded too. The name of the crawler is `GenReadyBot-SelfHosted`. When it scans a whole site, it follows the `robots.txt` of that site.
- **The services that you set up with a key.** For example, with a Gemini key, text from the pages you scan goes to Google. [Keys](keys.md) lists all services.

Docker downloads the images from GitHub and Docker Hub when you install or upgrade.

## Questions and errors

Look in [Fix a problem](problems.md) first. If your error is not there, [open an issue](https://github.com/genready/genready/issues) and add the output of this command. It has no passwords or keys:

```bash
docker compose exec app node dist/cli.js doctor
```
