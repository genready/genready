# PRICING.md — GenReady AI Pricing Strategy

> Last updated: 2026-02-25

## Launch Strategy

**Phase 1 (Now → Post-Pilot):** Free plan only. Gather feedback, polish the experience, validate the value prop.

**Phase 2 (Post-Pilot):** Introduce paid tiers once we've confirmed product-market fit and ironed out friction.

---

## Plans

### 🆓 Free
- **5 scans/month**
- **5 API & MCP calls/month**
- Full readiness score + detailed report
- Scan history

### ⚡ Start — $19/month ($13/mo annual, ~30% off)
- **100 scans/month**
- **100 API calls/month**
- Everything in Free +
- PDF export
- Overage: **$0.15 per additional scan**

### 💼 Pro — $49/month ($34/mo annual, ~30% off)
- **500 scans/month**
- **1,000 API calls/month**
- Everything in Start +
- Bulk scanning (CSV upload)
- White-label PDF reports
- Priority support
- Overage: **$0.10 per additional scan**

### 🔌 API & MCP — $29/month ($20/mo annual, ~30% off)
- **1,000 API & MCP calls/month**
- REST API + MCP server access
- For developers, AI agents, and integrations
- No web UI premium features
- Overage: **$0.02 per additional request**

---

## Soft Paywall (Exceeded Limits)

When a user exceeds their plan's scan or API/MCP credits:

**Shown (free):**
- Overall AI Readiness score
- Category ratings for: Content, Readability, Crawlability

**Hidden (upgrade required):**
- Detailed breakdowns within each category
- Specific recommendations and action items
- All granular analysis data

**UX:** Show the scores with a blurred/locked detailed section and a clear CTA to subscribe for full access. The user still gets value (they see their scores) but needs to upgrade to see *what to fix*.

---

## API & MCP Use Cases

1. **SEO agencies** — Integrate AI readiness checks into client audit workflows
2. **CI/CD pipelines** — Check readiness on every deploy (like Lighthouse CI for AI)
3. **Monitoring dashboards** — Pull scores into Grafana/Datadog for tracking over time
4. **CMS plugins** — WordPress/Webflow plugins showing AI readiness in admin panels
5. **AI agents** — MCP-connected agents that assess readiness as part of automated workflows

---

## Notes

- Annual billing: ~30% discount across all plans
- Free plan is generous enough (5 scans + history) to demonstrate value before conversion
- API & MCP plan captures developer/agent buyer who doesn't need the web UI
- Pro overage is cheaper than Start as a higher-tier perk
- No enterprise tier yet — add when demand signals appear
