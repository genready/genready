# PRICING.md — GenReady Plans and Entitlements

> Last updated: 2026-12-05 (Phase 1a: plans Pro, Studio and Agency)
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

Five plans exist in `shared/plans.ts`: `free`, `pro`, `agency`, `agency50`, and
`internal` (staff/admin only, not sold, not shown on the pricing page). Plan
decisions of 2026-12-05: Pro 3 sites, Studio 20, Agency 50. Plan keys stay
`agency` (Studio) and `agency50` (Agency); only the labels changed.

|                                  | Free                                | Pro — $29/mo                 | Studio — $149/mo             | Agency — $299/mo             |
| -------------------------------- | ----------------------------------- | ---------------------------- | ---------------------------- | ---------------------------- |
| Scans (scores)                   | Unlimited*                          | Unlimited*                   | Unlimited*                   | Unlimited*                   |
| Recommendations & fixes          | First full report per domain (3/mo) | ✓                            | ✓                            | ✓                            |
| Monitored domains                | 1                                   | 3                            | 20                           | 50                           |
| Seats                            | 1                                   | 1                            | 1 (team accounts not built)  | 1 (team accounts not built)  |
| Site analysis                    | —                                   | Weekly per domain            | Weekly per domain            | Weekly per domain            |
| Scheduled scan slots             | 0                                   | 15                           | 100                          | 250                          |
| Trends, alerts, fix verification | —                                   | ✓                            | ✓                            | ✓                            |
| PDF export                       | — (403)                             | ✓                            | ✓ (white-label)              | ✓ (white-label)              |
| API/MCP single-page scans/month  | 100 (score-only)                    | 2,000 (full)                 | 10,000 (full)                | 25,000 (full)                |
| Site analysis page cap           | 10                                  | 1,000                        | 5,000                        | 5,000                        |
| Report history                   | 30 days                             | Unlimited (while subscribed) | Unlimited (while subscribed) | Unlimited (while subscribed) |
| Support                          | Community                           | Priority email               | Priority email               | Priority email               |

A site analysis uses the site's weekly run, from the dashboard or from an
agent (API or MCP). It uses no API credits.

The pricing page cards show sites and features only. The exact limits are in
the comparison table (`#fair-use`).

\* Guardrails, not selling points — see **Guardrails** below.

**Annual billing — planned, not live.** The design targets about 30% off:
$20/mo (Pro), $104/mo (Studio), $209/mo (Agency) billed annually. This is **not yet purchasable**: the
pricing page hides annual pricing behind the `ANNUAL_BILLING_ENABLED` flag
(currently `false`) until the corresponding annual Polar products exist. Don't
quote annual prices as live to customers until that flag flips and
annual Polar products exist for each paid plan.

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

### First full report (conversion hook)

- Anonymous scan → scores only, plus a signup CTA on the locked sections.
- On signup, a user gets **one fully unlocked report per domain**, capped at
  **3 domain grants per account per month** (`fullReportGrantsPerMonth` on the
  free plan; 0 on paid plans, which hold the entitlement outright).
- Grants are tracked per (user, registrable domain) in `report_unlocks`
  (`server/services/unlockService.ts`). Re-scanning the same domain after the
  grant reverts to scores-only with locked sections.
- This is web-only. API/MCP keys are gated purely by plan — no unlock grants over
  the API (see `API-MCP-SPEC.md` §4).

## Guardrails (not pricing tiers)

"Unlimited free scans" stays economically safe because of abuse guardrails, tuned
from real usage rather than sold as plan features:

| Guardrail                        | Value              | Source                                           |
| -------------------------------- | ------------------ | ------------------------------------------------ |
| Anonymous scans/day/IP           | 5                  | `ANON_SCANS_PER_DAY_PER_IP` in `shared/plans.ts` |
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

- **Free**: 100 calls/month, score-only responses with a `locked` manifest listing
  what a paid key would additionally return.
- **Pro**: 2,000 calls/month, full responses (recommendations + fix checklist
  included).
- **Studio**: 10,000 calls/month, full responses.
- **Agency**: 25,000 calls/month, full responses.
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

## Deploy Prerequisites (not yet done)

Before this pricing model can take live payments:

- Polar products: Pro $29/mo, Studio $149/mo (14-day trial), Agency
  $299/mo (14-day trial).
- Set `POLAR_PRO_PRODUCT_ID`, `POLAR_AGENCY_PRODUCT_ID` and
  `POLAR_AGENCY50_PRODUCT_ID`.
- Apply migration 0007.
- Flip `ANNUAL_BILLING_ENABLED` once the annual products exist.

## Notes

- There are no existing subscribers to migrate — the old `starter` and `business`
  plan configs were deleted outright, no grandfathering logic exists or is needed.
- Trial credits and welcome credits were removed as part of this pivot; there is
  no free-trial-credit concept anymore, only the guardrails above.
- History retention on free is 30 days (`PLANS.free.historyDays`); paid plans are
  unlimited while subscribed.
