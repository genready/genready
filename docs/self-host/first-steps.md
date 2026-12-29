# First steps

GenReady must run on your computer. To start it, run this command in the `genready` folder:

```bash
docker compose up -d --wait --wait-timeout 300
```

Then open http://localhost:3030. If you changed the port, use your own number.

## Create your account

You see the form "Create Account" and the line "This server has no account yet. The first account manages the server."

1. Enter a username, your email address and a password. The password needs at least 8 characters, with a capital letter, a small letter, a number and a special character such as `!`.
2. Click "Create Account".

You are now on the page "Page scans".

Use an email address that belongs to you, because you sign in with it. This first account is the admin. After it, sign-up closes. To let other people in, read [Server](server.md#let-other-people-in).

## Scan a page

1. On the page "Page scans", enter the address of a public page, for example `https://example.com`.
2. Click "Scan page".

You see the progress, then the report. If you see "This page scan failed", the page gives the reason. GenReady cannot scan `localhost` or an address in your private network.

## Read the report

The report has tabs. "Summary" opens first and shows the score and the first things to fix.

| Where              | What it tells you                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| AI Readiness Score | 85 or more is "Pass", 50 to 84 is "Fair", less than 50 is "Fail".                                                                 |
| Fixes              | What to change, sorted from "Critical" to "Low".                                                                                  |
| Content            | How useful the text is for an AI answer: sources, structure, dates, author.                                                       |
| Crawlability       | If AI bots can reach and read the page.                                                                                           |
| Agent readiness    | How many of 8 checks for AI agents the page passes.                                                                               |
| What AI reads      | The text that a bot gets from the page. If an important part is missing here, a bot that does not run JavaScript may miss it too. |
| History            | The scores of the earlier scans of the page.                                                                                      |

Without an AI key, one line says "No AI text: this server has no AI key." The score and the checklist are still complete. To add the text, [add a free Gemini key](keys.md#gemini).

What to do with the report:

- Open "Fixes". Fix the "Critical" and "High" items first. Then scan the page again.
- Click "Copy" in the checklist and paste the list into your AI coding tool.
- Click "Share" to copy a link. Everyone who can open your copy and has the link sees the report with its fix list, without an account. On `localhost`, that is only you.

## Scan a whole site

1. Click "Sites" in the menu, then "Add a site".
2. Enter the name of your site, for example `example.com`, and click "Scan the site". GenReady looks for the pages of the site and groups them into sections, such as `/blog`.
3. Choose how many pages to scan in each section and click "Scan the site". One scan can have up to 5,000 pages. Start with a small number: a scan of a large site takes a long time.

"Overview" shows the score of the site. "Issues and fixes" in the menu lists the problems that repeat on many pages. To scan the site again later, click "Scan again". GenReady does not repeat a scan of a whole site by itself.

To show the report to another person, click "Share", then "Create link". Everyone who can open your copy and has the link sees the overview, the issues, the pages and the agent readiness, without an account. Until you create the link, only you can open the report. "Stop sharing" closes it again. Links to the reports of single pages stay open.

## Check a page every week

1. Open the report of an important page, for example your home page.
2. Open "Fixes" and go to "Schedule recurring scans". "weekly" is already selected.
3. Click "Schedule".

You see the message "Scheduled scan created". To see all of them, click "Page scans" in the menu, then "Schedules". There you can also click "Add scan" for another page.

GenReady must run to do a scan. If your computer was off at the planned time, GenReady does the scan after the next start.

## What next

- [Add a key](keys.md) for AI text, Google Search Console or email.
- [Connect your AI agent](connect-your-agent.md), so it reads the reports and fixes your pages.
