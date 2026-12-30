# PRICING.md — GenReady Plans and Entitlements

> Last updated: 2026-12-19 (Phase 3c: sized Pro and Agency plans, annual billing, 7-day trial)
> Source of truth for numbers in this file: `shared/plans.ts` (limits, prices) and
> `shared/reportSections.ts` (the paywall line). If this doc and the code disagree,
> the code wins — fix this doc.

## The Pivot

GenReady used to price on scan volume (free / starter / pro / business, gated by
reports per month). That fought the growth loop: scans are the acquisition and
sharing moment, and metering them suppressed word-of-mouth. It also meant every
scan-limit conversation was a customer-hostile "you've hit your cap" wall instead
of a value conversation.

As of this pivot, **measurement is free and unlimited** (behind abuse guardrails,
not pricing tiers) and **remediation and monitoring are what's paid for**. Anyone —
signed in or anonymous — can scan a URL and see every score: overall, category, and
sub-metric. What's gated is _why_ a score is low and _what to do about it_, plus the
ongoing relationship with a domain: recurring scans, trends, alerts, and fix
verification. That recurring-monitoring product is the retention engine; a
one-time unlocked report is not, which is why paid plans buy monitored domains, not
a bigger scan bucket.

## Plans

Plan keys in `shared/plans.ts`: `free`, six sold sizes (`pro1`, `pro3`, `pro5`,
`agency10`, `agency25`, `agency50`), two legacy keys (`pro`, `agency`) and
`internal`. The legacy keys stay for accounts that still hold them. They are not
sold and not shown on the pricing page. `internal` is staff only.

| Plan key   | Name            | Sites | Monthly | Annual (10 months) | Scheduled scan slots | API/MCP calls a month | Site check page cap |
| ---------- | --------------- | ----- | ------- | ------------------ | -------------------- | --------------------- | ------------------- |
| `free`     | Free            | 1     | $0      | -                  | 0                    | 100 (no page text)    | 10                  |
| `pro1`     | Pro 1 site      | 1     | $29     | $290               | 5                    | 2,000 (full)          | 1,000               |
| `pro3`     | Pro 3 sites     | 3     | $49     | $490               | 15                   | 2,000 (full)          | 1,000               |
| `pro5`     | Pro 5 sites     | 5     | $79     | $790               | 25                   | 2,000 (full)          | 1,000               |
| `agency10` | Agency 10 sites | 10    | $199    | $1,990             | 50                   | 10,000 (full)         | 5,000               |
| `agency25` | Agency 25 sites | 25    | $449    | $4,490             | 125                  | 25,000 (full)         | 5,000               |
| `agency50` | Agency 50 sites | 50    | $799    | $7,990             | 250                  | 50,000 (full)         | 5,000               |

Every paid plan has the same features apart from the white-label PDF report and
priority support, which only Agency has. Every paid plan has weekly site analysis
per site, trends, alerts, fix verification, PDF export, history while subscribed
and email support (Agency: priority email). Free has the fix checklist on every
signed-in scan, 30 days of history, community support and one AI snapshot for each
account (5 prompts in 4 AI engines, one time). AI answer tracking needs a paid plan. Every plan has 1 seat (team accounts are not built).

Legacy keys: `pro` is 3 sites at $29 a month, `agency` is 20 sites at $149 a
month (the old Studio plan). Both are monthly only.

**Free trial.** Every sold paid plan starts with a 7-day free trial (`TRIAL_DAYS`).
A card is needed. The first charge is on day 8. Cancel before and the customer pays
nothing. One trial for each account. An Agency trial counts at most 10 sites
(`AGENCY_TRIAL_SITE_CAP`), whatever the size.

**Annual billing.** Live. The annual price is ten months of the monthly price, so
two months are free. The pricing page shows the monthly equivalent with cents
($290 a year is $24.17 a month).

**The 14-day money-back guarantee** in the terms and the refund policy is a
separate promise from the trial. It stays at 14 days.

**Changing plan.** A paid customer changes plan on the billing page
(`/profile/billing`), not on the pricing page. A larger plan or a move to annual
applies at once. A smaller plan or a move to monthly applies at the end of the paid
period, and the customer picks which sites stay active. The others pause.

A site analysis uses the site's weekly run, from the dashboard or from an
agent (API or MCP). It uses no API credits.

The pricing page cards show sites and features only. The exact limits are in
the comparison table (`#fair-use`).

\* Guardrails, not selling points — see **Guardrails** below.

**Add-ons — designed, not built (post-Phase-1):** extra monitored domains,
API overage packs, citation tracking. None of these exist yet; don't sell them.

**Roadmap features — not built:** team seats, AI bot analytics, citation
tracking and competitive benchmarking. Their feature keys exist in
`shared/plans.ts` but no plan grants them, and every plan has 1 seat.
`client/src/lib/no-unbuilt-feature-claims.test.ts` fails the build if
customer-facing copy promises any of them.

## The Paywall Line

**Free users see every score. Paid users see why and what to do.**

The mapping from report section to feature entitlement lives in
`shared/reportSections.ts` (`SECTION_FEATURES`). Sections marked `'open'` are
visible to everyone, including anonymous users:

- `overallScore`, `categoryScores`, `subMetricScores`, `checkStatuses` — **open**
- `recommendations`, `fixChecklist`, `contentDetail` — gated behind
  `report.recommendations`
- `pdfExport` — gated behind `report.pdfExport`

Moving the paywall line is a one-line edit to that map (or to a plan's `features`
array in `shared/plans.ts`) — never a code change to the serializer.

**Enforcement is server-side, at one choke point.** `serializeReportForViewer`
(`server/services/reportSerializer.ts`) strips the fields backing locked sections
before the response leaves the server and attaches a
`meta.locked: ReportSectionId[]` manifest. The web client renders blurred teaser
placeholders from that manifest. The REST API and MCP paths use the same
entitlement logic (`server/utils/apiResponseGating.ts`), returning a top-level
`locked` array on report responses — see `API-MCP-SPEC.md` for the response shape.
Locked data never reaches the client on any surface.

### Fix checklist (conversion hook)

- Everyone gets the fix checklist on every scan of the web report, also without
  an account. Anonymous visitors get 3 scans a day per IP. There is no monthly
  grant count and no per-domain unlock.
- An API key or an agent on Free gets the same fix checklist
  (`apiReportEntitlements` in `server/services/entitlementService.ts`). A WordPress
  scan without an account does not.
- The fix files and PDF export stay paid.
- The check of a fix (`verify_findings`) and the extracted page text also stay
  paid over API and MCP (`server/utils/apiResponseGating.ts`, see
  `API-MCP-SPEC.md` §4).
- The old table `report_unlocks` is dropped by migration 0034.

## Guardrails (not pricing tiers)

"Unlimited free scans" stays economically safe because of abuse guardrails, tuned
from real usage rather than sold as plan features:

| Guardrail                        | Value              | Source                                           |
| -------------------------------- | ------------------ | ------------------------------------------------ |
| Anonymous scans/day/IP           | 3                  | `ANON_SCANS_PER_DAY_PER_IP` in `shared/plans.ts` |
| Signed-in free scans/day/user    | 30                 | `PLANS.free.scansPerDayPerUser`                  |
| Paid plans (pro/agency/internal) | No daily guardrail | `scansPerDayPerUser: null`                       |

Both guardrails return `429` when exceeded. **Content-hash cache exclusion:** a
re-scan of a URL whose fetched content hasn't changed within the cache TTL serves
the cached analysis, costs effectively nothing, and does **not** count against
either guardrail (`fromCache` reports are excluded from the daily count in
`server/services/usageService.ts: countTodayNonCachedReports`). Popular URLs —
the viral, shareable case — are free to re-serve.

PDF export on the free plan returns `403` (`report.pdfExport` not in the free
plan's `features`), not a locked-section teaser — it's an outright plan gate, not
part of the report paywall line.

## API and MCP

No separate developer plan — API/MCP access is a dimension of the plans,
enforced by the same entitlement engine as the web report:

- **Free**: 100 calls/month, the scores and the fix checklist, with a `locked`
  manifest listing what a paid key would additionally return.
- **Pro** (every size): 2,000 calls/month, full responses, checks of a fix and fix
  files.
- **Agency 10 / 25 / 50 sites**: 10,000 / 25,000 / 50,000 calls/month, full responses.
- Only `POST /analyze` (single-page scan) uses a credit. A site analysis uses the
  weekly run, not credits. Reading reports, findings and fix checks is free.
- Every call counts once against the monthly allowance regardless of `scope`
  (`full` / `content` / `crawlability`) — there is no per-scope credit weighting.
  When the allowance is exhausted: `402 CREDITS_EXHAUSTED`.
- Rate limits follow the plan: 60 requests/min on Free, 120 on Pro, 300 on the
  agency plans (`server/utils/apiRateTiers.ts`).
- Overage packs are designed (§4 of the pivot spec) but **not implemented** —
  there's currently no way to buy extra calls mid-period.

Full request/response shapes, error codes, and the MCP tool schemas are in
`API-MCP-SPEC.md` and the generated `openapi.yaml`
(source: `server/openapi/generator.ts`, regenerate with the OpenAPI generator
script after changing descriptions there).

## Deploy Prerequisites

Before this pricing model takes live payments:

- Create 12 Polar products: Pro 1 / 3 / 5 sites and Agency 10 / 25 / 50 sites, each
  monthly and annual, at the prices in the table above. Set no trial on a product: the
  checkout sets the 7-day trial, and only for an account that has not used it.
- Give each product a different ID. When two env vars hold the same ID, the first
  mapping stays and the server logs a warning and emails an alert.
- Set the 12 product IDs, one for each `POLAR_<KEY>_<MONTH|YEAR>_PRODUCT_ID` name:
  `POLAR_PRO1_MONTH_PRODUCT_ID`, `POLAR_PRO1_YEAR_PRODUCT_ID`, and the same for
  `PRO3`, `PRO5`, `AGENCY10`, `AGENCY25` and `AGENCY50`. See `.env.cloud.example`.
- Keep `POLAR_PRO_PRODUCT_ID` and `POLAR_AGENCY_PRODUCT_ID` while accounts hold the
  legacy plans. They map the monthly legacy products.

## Notes

- There are no existing subscribers to migrate — the old `starter` and `business`
  plan configs were deleted outright, no grandfathering logic exists or is needed.
- Trial credits and welcome credits were removed as part of this pivot; there is
  no free-trial-credit concept anymore, only the guardrails above.
- History retention on free is 30 days (`PLANS.free.historyDays`); paid plans are
  unlimited while subscribed.
