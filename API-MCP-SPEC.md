# GenReady API & MCP Technical Specification

**Version:** 1.0  
**Date:** 2026-03-17  
**Status:** Draft

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Database Changes](#2-database-changes)
3. [API Key System](#3-api-key-system)
4. [REST API v1](#4-rest-api-v1)
5. [MCP Server](#5-mcp-server)
6. [Security](#6-security)
7. [Rate Limiting & Quotas](#7-rate-limiting--quotas)
8. [Monitoring & Observability](#8-monitoring--observability)
9. [Implementation Phases](#9-implementation-phases)

---

## 1. Architecture Overview

```
Clients (scripts, SaaS, CI/CD)          AI Agents (Claude, GPT, Cursor)
        │                                         │
        ▼                                         ▼
   REST API v1                              MCP Server
   /api/v1/*                          (stdio + SSE transport)
        │                                         │
        ▼                                         ▼
   ┌─────────────────────────────────────────────────┐
   │              API Auth Middleware                 │
   │         (API key validation + quota)             │
   └─────────────────────────────────────────────────┘
                         │
                         ▼
   ┌─────────────────────────────────────────────────┐
   │           Core Analysis Engine                   │
   │      (existing: workers, storage, scoring)       │
   └─────────────────────────────────────────────────┘
                         │
                         ▼
                    PostgreSQL
```

**Key principle:** MCP calls the same internal service layer as the REST API. One codebase, one billing system, one rate limiter.

---

## 2. Database Changes

### New table: `api_keys`

```sql
CREATE TABLE api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash VARCHAR(64) NOT NULL UNIQUE,        -- SHA-256 hash (never store plaintext)
  key_prefix VARCHAR(12) NOT NULL,             -- "gr_live_abc1" for display/lookup
  name VARCHAR(100) NOT NULL,                  -- user-given name ("CI Pipeline", "My App")
  scopes TEXT[] NOT NULL DEFAULT '{analyze}',  -- permission scopes
  last_used_at TIMESTAMP WITH TIME ZONE,
  last_ip VARCHAR(45),                         -- last IP that used this key
  expires_at TIMESTAMP WITH TIME ZONE,         -- optional expiry
  revoked_at TIMESTAMP WITH TIME ZONE,         -- soft revoke (null = active)
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_api_keys_user_id ON api_keys(user_id);
CREATE INDEX idx_api_keys_key_hash ON api_keys(key_hash);
CREATE INDEX idx_api_keys_key_prefix ON api_keys(key_prefix);
```

### New table: `api_usage_log`

```sql
CREATE TABLE api_usage_log (
  id BIGSERIAL PRIMARY KEY,
  api_key_id UUID NOT NULL REFERENCES api_keys(id),
  user_id UUID NOT NULL REFERENCES users(id),
  endpoint VARCHAR(100) NOT NULL,              -- "analyze", "report", "status"
  method VARCHAR(10) NOT NULL,
  status_code SMALLINT NOT NULL,
  response_time_ms INTEGER NOT NULL,
  ip VARCHAR(45),
  user_agent VARCHAR(500),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_api_usage_log_api_key_id_created ON api_usage_log(api_key_id, created_at);
CREATE INDEX idx_api_usage_log_user_id_created ON api_usage_log(user_id, created_at);
```

### Extend `users` table

```sql
ALTER TABLE users ADD COLUMN api_credits_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN api_credits_reset_at TIMESTAMP WITH TIME ZONE;
```

---

## 3. API Key System

### Key Format

```
gr_live_<32 random alphanumeric chars>
gr_test_<32 random alphanumeric chars>
```

- **Prefix `gr_live_`** — production, counts against quota
- **Prefix `gr_test_`** — test mode, returns mock data, no quota charge
- Total length: ~40 chars
- Shown to user **once** at creation, then only `key_prefix` is visible

### Key Lifecycle

1. **Create:** User requests key via dashboard → generate random key → show plaintext once → store SHA-256 hash + prefix
2. **Authenticate:** On each request, hash the provided key → lookup by hash → verify not revoked/expired
3. **Rotate:** Create new key → user updates their integration → revoke old key
4. **Revoke:** Set `revoked_at` timestamp → immediate rejection on next use

### Scopes

| Scope | Allows |
|-------|--------|
| `analyze` | Submit URLs for analysis |
| `report:read` | Retrieve report data |
| `report:list` | List own reports |
| `usage:read` | Read usage statistics |

Default scopes on creation: `['analyze', 'report:read', 'report:list', 'usage:read']`

---

## 4. REST API v1

**Base URL:** `https://genready.ai/api/v1`

All responses follow a consistent envelope:

```json
{
  "data": { ... },          // on success
  "error": {                // on failure
    "code": "RATE_LIMITED",
    "message": "Monthly API credit limit reached",
    "details": { ... }
  },
  "meta": {                 // always present
    "requestId": "req_abc123",
    "timestamp": "2026-03-17T06:00:00Z"
  }
}
```

### Authentication

```
Authorization: Bearer gr_live_xxxxx
```

Every request must include a valid API key. No anonymous API access.

---

### `POST /api/v1/analyze`

Submit a URL for analysis. Supports full analysis or individual modules.

**Request:**
```json
{
  "url": "https://example.com/page",
  "scope": "full",
  "options": {
    "waitForCompletion": false,
    "webhook": "https://your-app.com/hooks/genready"
  }
}
```

**`scope` parameter:**

| Value | What runs | Credit cost | Est. time |
|-------|-----------|-------------|-----------|
| `"full"` (default) | Content + Crawlability + AI analysis | 1 credit | ~25-40s |
| `"content"` | Content quality only (word count, statistics, quotes, freshness, structure, readability, heading quality, tone, uniqueness) | 0.5 credit | ~15-25s |
| `"crawlability"` | Technical crawlability only (robots.txt, sitemap, schema.org, HTTPS, meta directives, JS rendering, TTFB, HTML size, bot access) | 0.5 credit | ~10-15s |

- Half-credit scopes are rounded up at billing (e.g., 3 content-only calls = 2 credits)
- The `overall` score is only calculated on `"full"` scope. Partial scopes return their category score as the top-level score.
- Partial scopes skip the LLM-powered AI analysis step (recommendations are deterministic only)

**Response (async, 202):**
```json
{
  "data": {
    "reportId": "acae9782-f6aa-46d0-ae79-8aca8eb5a3bf",
    "scope": "content",
    "status": "queued",
    "estimatedSeconds": 18,
    "statusUrl": "/api/v1/reports/acae9782-.../status",
    "reportUrl": "/api/v1/reports/acae9782-..."
  },
  "meta": { "requestId": "req_xyz", "timestamp": "..." }
}
```

**Response (sync, waitForCompletion=true, 200):**
Returns the full report directly (same shape as `GET /api/v1/reports/:id`).

**Webhook payload (POST to user's URL):**
```json
{
  "event": "report.completed",
  "reportId": "acae9782-...",
  "url": "https://example.com/page",
  "scope": "full",
  "scores": {
    "overall": 78,
    "content": 71,
    "crawlability": 85
  },
  "reportUrl": "https://genready.ai/api/v1/reports/acae9782-...",
  "timestamp": "2026-03-17T06:01:30Z"
}
```

Webhook delivery: 3 retries with exponential backoff (5s, 30s, 300s). HMAC-SHA256 signature in `X-GenReady-Signature` header using user's webhook secret.

**Errors:**
| Status | Code | Reason |
|--------|------|--------|
| 400 | `INVALID_URL` | URL failed validation |
| 400 | `INVALID_SCOPE` | Scope must be `full`, `content`, or `crawlability` |
| 402 | `CREDITS_EXHAUSTED` | Monthly API credits used up |
| 429 | `RATE_LIMITED` | Too many requests per minute |

---

### `GET /api/v1/reports/:id/status`

Poll analysis progress.

**Response (200):**
```json
{
  "data": {
    "reportId": "acae9782-...",
    "scope": "full",
    "status": "analyzing",
    "progress": 65,
    "steps": {
      "fetch": "completed",
      "content_analysis": "in_progress",
      "crawlability_check": "pending",
      "ai_analysis": "pending"
    }
  }
}
```

For scoped analyses, only relevant steps are included:
- `scope: "content"` → steps: `fetch`, `content_analysis`
- `scope: "crawlability"` → steps: `fetch`, `crawlability_check`
- `scope: "full"` → steps: `fetch`, `content_analysis`, `crawlability_check`, `ai_analysis`

Status values: `queued` → `analyzing` → `completed` | `failed`

---

### `GET /api/v1/reports/:id`

Retrieve a completed report. Response shape adapts to the scope used during analysis.

**Response — full scope (200):**
```json
{
  "data": {
    "reportId": "acae9782-...",
    "url": "https://example.com/page",
    "scope": "full",
    "status": "completed",
    "createdAt": "2026-03-17T06:00:00Z",
    "completedAt": "2026-03-17T06:00:28Z",
    "scores": {
      "overall": 78,
      "content": 71,
      "crawlability": 85,
      "details": {
        "wordCount": { "score": 9.3, "value": 1995, "verdict": "optimal" },
        "statistics": { "score": 7.1, "count": 3, "verdict": "pass" },
        "expertQuotes": { "score": 6.5, "count": 2, "verdict": "warn" },
        "headingStructure": { "score": 7.5, "verdict": "pass" },
        "contentFreshness": { "score": 5.0, "verdict": "warn" },
        "schemaOrg": { "score": 8.0, "types": ["Article", "Organization"], "verdict": "pass" },
        "robotsTxt": { "score": 10, "aiCrawlersAllowed": true, "verdict": "pass" },
        "https": { "score": 10, "verdict": "pass" },
        "sitemap": { "score": 6.0, "verdict": "warn", "issue": "lastmod dates stale" },
        "jsRendering": { "score": 10, "ssrDetected": true, "verdict": "pass" }
      }
    },
    "recommendations": [
      {
        "priority": "high",
        "category": "content",
        "title": "Add more statistics and data points",
        "description": "Pages with 3+ cited statistics are 2.4x more likely to be referenced by AI."
      }
    ]
  }
}
```

**Response — content scope (200):**
```json
{
  "data": {
    "reportId": "b1234-...",
    "url": "https://example.com/page",
    "scope": "content",
    "status": "completed",
    "scores": {
      "content": 71,
      "details": {
        "wordCount": { "score": 9.3, "value": 1995, "verdict": "optimal" },
        "statistics": { "score": 7.1, "count": 3, "verdict": "pass" },
        "expertQuotes": { "score": 6.5, "count": 2, "verdict": "warn" },
        "headingStructure": { "score": 7.5, "h1Count": 1, "h2Count": 5, "verdict": "pass" },
        "contentFreshness": { "score": 5.0, "verdict": "warn" },
        "readability": { "score": 7.8, "gradeLevel": 9.2, "verdict": "pass" },
        "tone": { "score": 8.0, "dominant": "informational", "verdict": "pass" },
        "lexicalDiversity": { "score": 7.2, "ttr": 0.68, "verdict": "pass" },
        "fluffPenalty": { "score": 9.0, "verdict": "pass" },
        "uniqueness": { "score": 6.8, "verdict": "warn" }
      }
    },
    "recommendations": [
      {
        "priority": "high",
        "category": "content",
        "title": "Add more statistics and data points",
        "description": "Pages with 3+ cited statistics are 2.4x more likely to be referenced by AI."
      }
    ]
  }
}
```

**Response — crawlability scope (200):**
```json
{
  "data": {
    "reportId": "c5678-...",
    "url": "https://example.com/page",
    "scope": "crawlability",
    "status": "completed",
    "scores": {
      "crawlability": 85,
      "details": {
        "https": { "score": 10, "verdict": "pass" },
        "robotsTxt": { "score": 10, "aiCrawlersAllowed": true, "blockedBots": [], "verdict": "pass" },
        "sitemap": { "score": 6.0, "found": true, "urlCount": 342, "verdict": "warn", "issue": "lastmod dates stale" },
        "schemaOrg": { "score": 8.0, "types": ["Article", "Organization"], "verdict": "pass" },
        "metaDirectives": { "score": 10, "noindex": false, "nofollow": false, "verdict": "pass" },
        "jsRendering": { "score": 10, "ssrDetected": true, "verdict": "pass" },
        "ttfb": { "score": 9.0, "ms": 180, "verdict": "pass" },
        "htmlSize": { "score": 8.5, "bytes": 45200, "verdict": "pass" },
        "botAccess": { "score": 7.0, "wafDetected": false, "verdict": "pass" }
      }
    },
    "recommendations": [
      {
        "priority": "medium",
        "category": "crawlability",
        "title": "Update sitemap lastmod dates",
        "description": "Stale lastmod dates reduce crawl priority for AI bots."
      }
    ]
  }
}
```

If report is still in progress → 202 with status info.  
If report belongs to another user → 404 (not 403, to prevent ID enumeration).

---

### `GET /api/v1/reports`

List the authenticated user's reports.

**Query params:**
- `page` (default: 1)
- `limit` (default: 20, max: 100)
- `status` — filter by `completed`, `failed`, `analyzing`
- `since` — ISO date, reports created after
- `url` — filter by analyzed URL (partial match)

**Response (200):**
```json
{
  "data": {
    "reports": [
      {
        "reportId": "acae9782-...",
        "url": "https://example.com",
        "status": "completed",
        "scores": { "overall": 78, "content": 71, "crawlability": 85 },
        "createdAt": "2026-03-17T06:00:00Z"
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 47,
      "totalPages": 3
    }
  }
}
```

---

### `GET /api/v1/usage`

Current billing period usage stats.

**Response (200):**
```json
{
  "data": {
    "plan": "pro",
    "billingPeriod": {
      "start": "2026-03-01T00:00:00Z",
      "end": "2026-04-01T00:00:00Z"
    },
    "reports": { "used": 142, "limit": 500, "remaining": 358 },
    "apiCredits": { "used": 87, "limit": 200, "remaining": 113 },
    "overage": { "reportsOverage": 0, "apiOverage": 0, "cost": "$0.00" }
  }
}
```

---

### `GET /api/v1/ping`

Health check. No auth required.

**Response (200):**
```json
{
  "data": { "status": "ok", "version": "1.0", "timestamp": "2026-03-17T06:00:00Z" }
}
```

---

## 5. MCP Server

### Transport

- **Primary: stdio** — for local MCP clients (Claude Desktop, Cursor, Windsurf)
- **Secondary: SSE (Server-Sent Events)** — for remote/cloud MCP clients

### Configuration (Claude Desktop example)

```json
{
  "mcpServers": {
    "genready": {
      "command": "npx",
      "args": ["@genready/mcp-server"],
      "env": {
        "GENREADY_API_KEY": "gr_live_xxxxx"
      }
    }
  }
}
```

Or remote SSE:
```json
{
  "mcpServers": {
    "genready": {
      "url": "https://genready.ai/mcp",
      "headers": {
        "Authorization": "Bearer gr_live_xxxxx"
      }
    }
  }
}
```

### Tools

#### `analyze_website`

```json
{
  "name": "analyze_website",
  "description": "Analyze a website's readiness for AI search engines (ChatGPT, Perplexity, Google AI Overviews). Returns an AI readiness score with detailed breakdown and actionable recommendations. Use scope to run only content analysis or only crawlability checks — faster and cheaper than a full scan.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "url": {
        "type": "string",
        "description": "The full URL to analyze (e.g., https://example.com/page)"
      },
      "scope": {
        "type": "string",
        "enum": ["full", "content", "crawlability"],
        "description": "What to analyze. 'full' = everything (default). 'content' = content quality only (word count, statistics, readability, structure, tone, freshness). 'crawlability' = technical checks only (robots.txt, sitemap, schema.org, HTTPS, JS rendering, TTFB).",
        "default": "full"
      },
      "wait": {
        "type": "boolean",
        "description": "Wait for analysis to complete before returning (default: true). Set false for async.",
        "default": true
      }
    },
    "required": ["url"]
  }
}
```

**Behavior:** Calls `POST /api/v1/analyze` with `waitForCompletion=true` by default (agents expect synchronous answers). Returns the full report as structured content. On timeout (>120s), returns the reportId with status URL.

**Scope examples for agents:**
- After a deploy → `scope: "crawlability"` to verify robots.txt, sitemap, SSR all work
- Reviewing a draft → `scope: "content"` to check readability, structure, freshness
- Full audit → `scope: "full"` (or omit, it's the default)

#### `get_report`

```json
{
  "name": "get_report",
  "description": "Retrieve a previously generated AI readiness report by its ID. Use this to check on an async analysis or re-read a past report.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "report_id": {
        "type": "string",
        "description": "The report ID returned from analyze_website"
      }
    },
    "required": ["report_id"]
  }
}
```

#### `check_status`

```json
{
  "name": "check_status",
  "description": "Check the progress of a running analysis. Returns completion percentage and step-by-step status.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "report_id": {
        "type": "string",
        "description": "The report ID to check"
      }
    },
    "required": ["report_id"]
  }
}
```

### Resources (optional, future)

```json
{
  "name": "report://{report_id}",
  "description": "AI readiness report data",
  "mimeType": "application/json"
}
```

### MCP Response Format

Tool responses return structured content that agents can reason about:

```json
{
  "content": [
    {
      "type": "text",
      "text": "## AI Readiness Report: example.com\n\n**Overall Score: 78/100**\n\n### Content: 71/100\n- Word count: 1,995 (optimal) ✅\n- Statistics: 3 found ✅\n- Expert quotes: 2 detected ⚠️ (add more)\n\n### Crawlability: 85/100\n- HTTPS: ✅\n- Robots.txt: AI crawlers allowed ✅\n- Sitemap: Needs update ⚠️\n- Schema.org: Article, Organization detected ✅\n\n### Top Recommendations:\n1. **Add more data points** — pages with 3+ statistics are cited 2.4x more\n2. **Update sitemap lastmod dates** — stale dates reduce crawl priority\n3. **Add FAQ schema** — direct answer markup improves AI citation rate"
    }
  ]
}
```

---

## 6. Security

### Authentication
- API keys only (no cookie/session auth for API routes)
- Keys are hashed with SHA-256 before storage — plaintext never persists
- Key lookup by hash with constant-time comparison to prevent timing attacks

### Input Validation
- URL validation through existing `validateURL()` (SSRF protection, private IP blocking, protocol enforcement)
- All inputs validated with Zod schemas
- Request body size limit: 10KB
- URL max length: 2048 chars

### Transport
- HTTPS only (already enforced via HSTS)
- MCP stdio: inherently local, no network exposure
- MCP SSE: same HTTPS + API key auth as REST

### API Key Security
- Keys shown once at creation, never retrievable again
- Automatic revocation after 90 days of inactivity (configurable)
- Max 5 active keys per user
- Brute-force protection: 5 failed auth attempts per IP → 15min block

### Webhook Security
- HMAC-SHA256 signature on every webhook payload
- Webhook URLs validated (HTTPS only, no private IPs)
- Signature header: `X-GenReady-Signature: sha256=<hex>`
- Timestamp included to prevent replay attacks (reject if >5min old)

### Headers (all API responses)
```
X-Request-Id: req_abc123
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 58
X-RateLimit-Reset: 1710658800
Cache-Control: no-store
```

---

## 7. Rate Limiting & Quotas

### Rate Limits (per API key, per minute)

| Plan | Requests/min | Concurrent analyses | Burst |
|------|-------------|---------------------|-------|
| Free (trial) | 10 | 1 | 15 |
| Starter | 30 | 3 | 45 |
| Pro | 60 | 10 | 90 |
| Business | 120 | 25 | 180 |

### Monthly Quotas (from pricing tiers)

| Plan | API Credits/month | Overage/call |
|------|-------------------|-------------|
| Free | 5 trial | N/A |
| Starter ($19.99) | 20 | $0.08 |
| Pro ($49.99) | 200 | $0.05 |
| Business ($99.99) | 2,000 | $0.03 |

- `POST /api/v1/analyze` with `scope: "full"` → 1 API credit
- `POST /api/v1/analyze` with `scope: "content"` or `"crawlability"` → 0.5 API credit (rounded up at billing: 3 half-credit calls = 2 credits)
- Read endpoints (`GET /reports`, `GET /status`, `GET /usage`) are free (rate-limited but no credit cost)
- When credits exhausted: return `402` with upgrade prompt (no silent degradation)

### Implementation
- Redis-backed sliding window (existing rate limiter pattern)
- Quota checks at middleware level before hitting the analysis engine
- `X-RateLimit-*` headers on every response

---

## 8. Monitoring & Observability

### Logging
- Every API request logged to `api_usage_log` (endpoint, status, response time, IP)
- Structured JSON logs (existing Pino setup)
- Sensitive data (full API keys, webhook URLs) never logged

### Metrics (expose via `/api/v1/internal/metrics` — admin only)
- API requests per minute by endpoint
- P50/P95/P99 response times
- Error rate by status code
- Active analyses count
- Credit consumption rate

### Alerting (future)
- >5% error rate → alert
- P95 latency >10s → alert  
- Single user consuming >80% of quota in first week → usage notification

---

## 9. Implementation Phases

### Phase 1: API Key Infrastructure (2-3 days)
- `api_keys` table + Drizzle schema
- Key generation, hashing, validation middleware
- Dashboard UI: create, list, revoke keys
- Key displayed once on creation with copy button

### Phase 2: REST API v1 Endpoints (3-4 days)
- `/api/v1/analyze` — wraps existing analysis engine
- `/api/v1/reports/:id` + `/status` — read from existing storage
- `/api/v1/reports` — list with pagination + filters
- `/api/v1/usage` — quota consumption
- `/api/v1/ping` — health check
- API-specific rate limiter + quota middleware
- `api_usage_log` table + logging middleware
- Consistent error envelope + request IDs

### Phase 3: Webhook System (1-2 days)
- Webhook URL registration (per API key)
- HMAC-SHA256 signed delivery
- Retry queue (3 attempts, exponential backoff)
- Delivery log visible in dashboard

### Phase 4: MCP Server (2-3 days)
- `@genready/mcp-server` npm package (TypeScript, uses official `@modelcontextprotocol/sdk`)
- stdio transport (primary)
- SSE transport endpoint at `https://genready.ai/mcp`
- 3 tools: `analyze_website`, `get_report`, `check_status`
- Calls REST API internally (same auth, same quotas)

### Phase 5: Documentation & Launch (1-2 days)
- API docs page on genready.ai (`/docs/api`)
- Interactive API playground (try a request)
- MCP installation guide
- Code examples (Python, JavaScript, cURL)
- Update marketing: "The AI readiness tool that AI agents use"

### Phase 6: Polish (ongoing)
- API dashboard with usage charts
- Key rotation workflow
- Overage billing via Paddle
- Rate limit notifications
- SDK packages (Python, Node.js)

---

## 10. Metric Registry & Naming

### Why a Registry

All metric names exposed in the API are derived from a **single metric registry** (`server/config/metricRegistry.ts`). This means:

- Renaming a metric in the registry **automatically** updates API responses, MCP tool output, and the web UI
- No hardcoded metric names in API response serializers
- Deprecating a metric = flagging it in the registry → it stops appearing in API responses

### Content Metrics (11 sub-metrics + 2 modifiers)

| Registry Key | Current Display Name | Category | Weight |
|-------------|---------------------|----------|--------|
| `entity_ratio` | Entity-to-Token Ratio | Density (30%) | 60% |
| `fluff_penalty` | Fluff/Bloat Penalty | Density (30%) | 40% |
| `outbound_citations` | Outbound Citation Density | Factuality (25%) | 55% |
| `semantic_cohesion` | Semantic Cohesion | Factuality (25%) | 45% |
| `heading_cleanliness` | DOM Heading Cleanliness | Structure (20%) | 35% |
| `table_list_density` | Table/List Density | Structure (20%) | 30% |
| `json_ld_schema` | JSON-LD Schema | Structure (20%) | 20% |
| `metadata_quality` | Metadata Quality | Structure (20%) | 15% |
| `metadata_freshness` | Metadata Freshness | Freshness (15%)* | 67% |
| `temporal_density` | Temporal Word Density | Freshness (15%)* | 33% |
| `lexical_diversity` | Lexical Diversity (TTR) | Uniqueness (10%) | 100% |
| `author_bonus` | Author/Authoritativeness | Modifier | +0 to +0.5 |
| `tone_alignment` | Tone/Audience Alignment | Modifier | ×0.99 to ×1.01 |

*Freshness is excluded for homepages and non-article page types (Product, FAQ, etc.)

### Crawlability Metrics (11 scored sub-metrics)

| Registry Key | Current Display Name | Max Points |
|-------------|---------------------|-----------|
| `https` | HTTPS | 18 |
| `robots_txt` | Robots.txt (AI Agent Access) | 18 |
| `waf_detection` | WAF/Bot Blocking | 15 |
| `ttfb` | TTFB/Latency | 10 |
| `xml_sitemap` | XML Sitemap | 10 |
| `ai_meta_directives` | AI Meta Directives | 8 |
| `html_size` | HTML Payload Size | 7 |
| `paywall` | Paywall Detection | 5 |
| `llm_txt` | llm.txt | 4 |
| `alt_text` | Alt Text Coverage | 3 |
| `internal_links` | Internal Link Presence | 2 |

Gate system: Fatal (WAF/robots block all) → cap 10, Severe (noai/paywall/no HTTPS) → cap 30, Major (partial bot blocking) → cap 50.

### Overall Score

`overall = content_score × 50% + crawlability_score × 50%`

### Renaming Metrics

To rename a metric:
1. Update `displayName` in the metric registry
2. API responses, MCP output, and web UI all read from the registry — **no other changes needed**
3. The `registryKey` (e.g., `entity_ratio`) stays stable as the machine-readable identifier — clients should key on this, not the display name

API responses include both:
```json
{
  "key": "entity_ratio",
  "name": "Entity-to-Token Ratio",
  "score": 7.2,
  "verdict": "pass"
}
```

This way external integrations use `key` (stable, never changes) while display `name` can be updated freely.

### Deprecated Metrics

Schema Markup scoring was noted in code as "moving to Content pillar" — it is currently **not scored** in crawlability. It will not appear in API responses.

To deprecate a metric: set `deprecated: true` in the registry → it's excluded from API/MCP responses and score calculations.

---

## Appendix: cURL Examples

### Analyze a website (full)
```bash
curl -X POST https://genready.ai/api/v1/analyze \
  -H "Authorization: Bearer gr_live_xxxxx" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com"}'
```

### Content-only analysis
```bash
curl -X POST https://genready.ai/api/v1/analyze \
  -H "Authorization: Bearer gr_live_xxxxx" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com", "scope": "content"}'
```

### Crawlability-only check
```bash
curl -X POST https://genready.ai/api/v1/analyze \
  -H "Authorization: Bearer gr_live_xxxxx" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com", "scope": "crawlability"}'
```

### Poll status
```bash
curl https://genready.ai/api/v1/reports/REPORT_ID/status \
  -H "Authorization: Bearer gr_live_xxxxx"
```

### Get report
```bash
curl https://genready.ai/api/v1/reports/REPORT_ID \
  -H "Authorization: Bearer gr_live_xxxxx"
```

### Python example
```python
import requests
import time

API_KEY = "gr_live_xxxxx"
BASE = "https://genready.ai/api/v1"
headers = {"Authorization": f"Bearer {API_KEY}"}

# Submit analysis
resp = requests.post(f"{BASE}/analyze",
    headers=headers,
    json={"url": "https://example.com"})
report_id = resp.json()["data"]["reportId"]

# Poll until complete
while True:
    status = requests.get(f"{BASE}/reports/{report_id}/status",
        headers=headers).json()
    if status["data"]["status"] in ("completed", "failed"):
        break
    time.sleep(3)

# Get full report
report = requests.get(f"{BASE}/reports/{report_id}",
    headers=headers).json()
print(f"AI Readiness Score: {report['data']['scores']['overall']}/100")
```

### JavaScript example
```javascript
const API_KEY = 'gr_live_xxxxx';
const BASE = 'https://genready.ai/api/v1';
const headers = { 'Authorization': `Bearer ${API_KEY}`, 'Content-Type': 'application/json' };

// Synchronous (wait for completion)
const resp = await fetch(`${BASE}/analyze`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ url: 'https://example.com', options: { waitForCompletion: true } })
});
const { data } = await resp.json();
console.log(`Score: ${data.scores.overall}/100`);
```
