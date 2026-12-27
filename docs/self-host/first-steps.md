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

You are now on your dashboard.

Use an email address that belongs to you, because you sign in with it. This first account is the admin. After it, sign-up closes. To let other people in, read [Server](server.md#let-other-people-in).

## Scan a page

1. Under "Analyze any page for AI readiness", enter the address of a public page, for example `https://example.com`.
2. Click "Analyze".

You see the progress, then the report. If you see "Analysis Could Not Be Completed", the page gives the reason. GenReady cannot scan `localhost` or an address in your private network.

## Read the report

Start at the top and work down.

| Part                  | What it tells you                                                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| AI Readiness Score    | 85 or more is "Pass", 50 to 84 is "Fair", less than 50 is "Fail".                                                                 |
| Content               | How useful the text is for an AI answer: sources, structure, dates, author.                                                       |
| Crawlability          | If AI bots can reach and read the page.                                                                                           |
| Agents                | How many of 8 checks for AI agents the page passes.                                                                               |
| How AI sees your site | The text that a bot gets from the page. If an important part is missing here, a bot that does not run JavaScript may miss it too. |
| Fix Checklist         | What to change, sorted from "Critical" to "Low".                                                                                  |

Without an AI key, one line says "No AI text: this server has no AI key." The score and the checklist are still complete. To add the text, [add a free Gemini key](keys.md#gemini).

What to do with the report:

- Fix the "Critical" and "High" items first. Then scan the page again.
- Click "Copy" in the checklist and paste the list into your AI coding tool.
- Click "Share report" to copy a link. Everyone who can open your copy and has the link sees the report with its fix list, without an account. On `localhost`, that is only you.

## Scan a whole site

1. On the dashboard, find "Your sites" and click "Analyze a full site".
2. Enter the name of your site, for example `example.com`, and click "Analyze site". GenReady looks for the pages of the site and groups them into sections, such as `/blog`.
3. Choose how many pages to scan in each section and click "Start analysis". One scan can have up to 5,000 pages. Start with a small number: a scan of a large site takes a long time.

You see one page for the site, with the problems that repeat on many pages. To scan the site again later, click "Run site analysis". GenReady does not repeat a scan of a whole site by itself.

## Check a page every week

1. Open the report of an important page, for example your home page.
2. Go to "Schedule recurring scans". "weekly" is already selected.
3. Click "Schedule".

You see the message "Scheduled scan created". To see all of them, open the account menu at the top right and click "Scheduled scans". There you can also click "Add scan" for another page.

GenReady must run to do a scan. If your computer was off at the planned time, GenReady does the scan after the next start.

## What next

- [Add a key](keys.md) for AI text, Google Search Console or email.
- [Connect your AI agent](connect-your-agent.md), so it reads the reports and fixes your pages.
