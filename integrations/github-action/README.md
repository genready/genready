# GenReady AI Readiness Check

Checks your site on every pull request for problems that stop AI search engines and agents reading it.

ChatGPT, Perplexity, Claude and the agents people now build all have to fetch and parse your pages before they can cite them. A routine change can quietly break that: a `robots.txt` rule that blocks PerplexityBot, a `noindex` left over from staging, structured data that gets lost. The page still looks fine in a browser, so it is easy to miss.

This runs on your pull requests and tells you.

**You need a paid GenReady plan or a self-hosted copy of GenReady.** With a free account, a scan of a `url` returns the scores but not the findings. The check then has nothing to judge, so the job fails and says why.

A self-hosted copy needs version 0.1.3 or later. An older one can show the result of the scan before. The check warns you when it can see that the copy is older, and with `domain-id` the job then fails.

## What it does

1. Scans the URL you give it and waits for the result.
2. Comments the result on the pull request. The next run replaces that comment.
3. Fails the job when a problem that was fixed before is back.

It also fails the job when the check itself did not run. See [When there is no result](#when-there-is-no-result).

## When a finding fails your build

A finding has to be all three of these before it fails anything:

|                                                  |                                                                                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Deterministic** (`determinism: deterministic`) | Something with a definite answer, like whether PerplexityBot is allowed in `robots.txt`. Never a judgement call such as "this reads like AI wrote it". |
| **High or critical**                             | Not cosmetic.                                                                                                                                          |
| **Already fixed once**                           | GenReady saw the problem at this address, later saw that it was gone, and now sees it again.                                                           |

So no finding can fail your first run, because GenReady has no history for the address yet. A new problem does not fail the job either. It is in the comment, together with everything else that does not meet all three conditions.

We chose this on purpose. People turn off a check that fails on day one, and then it catches nothing. If you want a stricter gate once your site is clean, set `fail-on: high`.

### Deploy previews

GenReady keeps the history per address. If every pull request gets a preview at a new address, there is no history to compare with, and `regressed` has almost nothing to find. You have two ways around that:

- Use `fail-on: high` for previews. It needs no history. Some hosts add `noindex` to every preview, and that is then a finding of its own.
- Run the check on your live address after each deploy, with the default `regressed`.

## Quick start

**1. Create an API key** at [genready.ai/api-keys](https://genready.ai/api-keys). The key needs these permissions:

- For `url`: `analyze` and `report:read`. New keys have both.
- For `domain-id`: `domain:read` ("Read site data"). It is off by default, so tick it.

**2. Add it to your repository** as a secret named `GENREADY_API_KEY`:
Settings → Secrets and variables → Actions → New repository secret.

**3. Add the workflow** at `.github/workflows/ai-readiness.yml`:

```yaml
name: AI readiness
on: pull_request

permissions:
  contents: read
  pull-requests: write # only needed for the comment

jobs:
  genready:
    runs-on: ubuntu-latest
    steps:
      - uses: odb366/genready-verify-action@v1
        with:
          api-key: ${{ secrets.GENREADY_API_KEY }}
          url: https://your-site.com
```

GitHub gives no secrets to a pull request from a fork or from Dependabot, so the check cannot run there and the job fails. To skip those, add this line under `genready:`:

```yaml
if: github.event.pull_request.head.repo.full_name == github.repository && github.actor != 'dependabot[bot]'
```

The workflow above checks the live site, which does not have the change of the pull request yet. To check the change itself, set `url` to your deploy preview. Many hosts give it as a step output, for example `${{ steps.deploy.outputs.preview-url }}`. GenReady must be able to open the address, so a preview behind a login does not work.

Each scan uses one API credit.

## Options

| Input          | Required | Default             | What it does                                                                             |
| -------------- | -------- | ------------------- | ---------------------------------------------------------------------------------------- |
| `api-key`      | yes      |                     | Your GenReady API key, from a secret.                                                    |
| `url`          | one of   |                     | The URL to scan. Uses one credit.                                                        |
| `domain-id`    | one of   |                     | Read the latest site analysis of a monitored domain instead of scanning. Uses no credit. |
| `fail-on`      | no       | `regressed`         | `regressed`, `high`, or `never`. See below.                                              |
| `comment`      | no       | `true`              | Post the result on the pull request.                                                     |
| `github-token` | no       | `github.token`      | Used to post the comment. The default is fine.                                           |
| `api-url`      | no       | GenReady production | The API of a self-hosted copy, such as `https://genready.example.com/api/v1`.            |

### `fail-on`

- **`regressed`** (default): fails on a confirmed fix that broke again.
- **`high`**: fails on any deterministic high or critical problem, whether or not it was ever fixed. Choose this once your site is clean and you want it kept that way.
- **`never`**: reports in the comment and does not fail for a finding or a failed scan. A good way to watch it for a week before letting it block anything. It still fails for a setup that you have to correct, such as a wrong key.

## When there is no result

A scan can fail: the site is down, it refuses our crawler, or the scan is not complete after 5 minutes. That is not a regression, but nothing was checked either, and a green check would hide it. So the job fails with the reason, and the comment says "not checked". With `fail-on: never` you get a warning instead.

Sometimes there is a result, but a part of it is missing. The job then shows the findings, says "not checked" for the missing part, and fails (with `never`: warns):

- GenReady could not check `robots.txt`, so nobody knows if AI crawlers may read the site.
- GenReady could not compare the scan with the earlier ones, so it does not know what came back.
- With `domain-id`: the site analysis is older than 8 days, or no page could be read. The result always shows the date of the analysis and the number of pages that could not be read. The check does not start an analysis itself, so run a new one in GenReady when the last one is too old.

When GenReady answers that there are too many requests, the check waits up to 60 seconds and tries again, at most 3 times.

A wrong key, no credits left, a missing permission or a plan without the findings always fails the job, also with `never`.

## Outputs

The outputs are empty when there is no result at all.

| Output           | What it is                                       |
| ---------------- | ------------------------------------------------ |
| `findings-count` | How many findings came back.                     |
| `blocking-count` | How many of them failed the job.                 |
| `report-url`     | Link to the full report, when a URL was scanned. |

## Good to know

- **No dependencies.** A few plain JavaScript files, run by the Node already on the runner. It needs Node 20 or later. Nothing to install.
- **The comment is replaced, not repeated.** A long-running pull request keeps one comment with the newest result.
- **A failed comment does not fail the build.** Comment permissions vary by trigger; if posting fails, the result is still in the job summary.
- **The check does not show your key**, not in the log, the summary, the comment or the outputs. It also leaves out a password and everything after the `?` in the address it scans.
- **It does not follow redirects of the API.** Your key goes only to the address in `api-url`.
