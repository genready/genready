# GenReady API & MCP Technical Specification

> This started as the first design, from March 2026. Parts of it are corrected, others are out of date. For the API and the MCP server of today, read the [REST API reference](https://genready.ai/docs/api) and the [MCP page](https://genready.ai/docs/mcp).

**Version:** 1.0  
**Date:** 2026-03-17  
**Status:** Draft — architecture and endpoint shapes below reflect what shipped. Plan
names, credit weighting, and rate-limit tiers described in this draft predate the
2026-07-03 pricing pivot and have been corrected in place where wrong; for the
current source of truth on plans/allowances see `shared/plans.ts` and `PRICING.md`.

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

**Not implemented as drafted.** The shipped design derives monthly API usage from
`api_usage_log` row counts within the user's billing-anniversary month
(`server/services/usageService.ts: countMonthlyApiCredits`) rather than a running
counter column on `users`. There is no `api_credits_used` / `api_credits_reset_at`
column — usage checks are computed on read, which avoids counter-drift and reset-job
bugs at the cost of one more query per check.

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

| Scope         | Allows                   |
| ------------- | ------------------------ |
| `analyze`     | Submit URLs for analysis |
| `report:read` | Retrieve report data     |
| `report:list` | List own reports         |
| `usage:read`  | Read usage statistics    |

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
    "message": "Too many requests. Please slow down.",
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

| Value              | What runs                                                                                                                                                                                                                                                                | Est. time |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `"full"` (default) | Content + Crawlability + AI analysis                                                                                                                                                                                                                                     | ~25-40s   |
| `"content"`        | Content quality only (Facts & Details, Filler Words, Detail Per Sentence, Key Facts First, Links to Sources, Topic Focus, Clear Subjects, Heading Structure, Tables and Lists, Schema Markup, Meta Tags, Freshness, Recent References, Word Variety, Content Repetition) | ~15-25s   |
| `"crawlability"`   | Technical crawlability only (HTTPS Security, AI Access Rules, Firewall, Loading Speed, Site Map, Meta Tags Restrictions, Page Size, Paywall Block, LLM File, Image Descriptions, Internal Links)                                                                         | ~10-15s   |

- Every call counts once against the plan's monthly allowance regardless of scope — there is no per-scope weighting or half-credit billing. Scope only changes what runs and how fast the report comes back.
- The `overall` score is only calculated on `"full"` scope. Partial scopes return their category score as the top-level score.
- Partial scopes skip the LLM-powered AI analysis step (recommendations are deterministic only)
- Free-plan keys receive score-only responses regardless of scope, with a `locked` array naming the withheld sections (see §4.1 below and `GET /api/v1/reports/:id`).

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

Webhook delivery: 3 retries, after about 30 s, 2 min and 10 min. HMAC-SHA256 of `<X-GenReady-Timestamp>.<raw body>` in the `X-GenReady-Signature` header, using the webhook secret.

**Errors:**

| Status | Code                | Reason                                             |
| ------ | ------------------- | -------------------------------------------------- |
| 400    | `INVALID_URL`       | URL failed validation                              |
| 400    | `INVALID_SCOPE`     | Scope must be `full`, `content`, or `crawlability` |
| 402    | `CREDITS_EXHAUSTED` | Monthly API credits used up                        |
| 429    | `RATE_LIMITED`      | Too many requests per minute                       |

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

Retrieve a completed report. Response shape adapts to the scope used during analysis
**and to the calling key's plan.** Every response carries a top-level `locked` array
naming which report sections were withheld (`recommendations`, `fixChecklist`,
`contentDetail`) — empty for Pro/Agency keys, populated for Free keys. This mirrors
the web report's `meta.locked` manifest (`server/utils/apiResponseGating.ts`); see
§3 of the pricing pivot design doc for the section → feature mapping.

**Response — full scope, Pro/Agency key (200):**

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
        "entity_ratio": {
          "key": "entity_ratio",
          "name": "Facts & Details",
          "score": 7.2,
          "wordCount": 1995,
          "verdict": "pass"
        },
        "fluff_penalty": {
          "key": "fluff_penalty",
          "name": "Filler Words",
          "score": 9.0,
          "verdict": "pass"
        },
        "sentence_density": {
          "key": "sentence_density",
          "name": "Detail Per Sentence",
          "score": 6.5,
          "highPct": 32,
          "verdict": "warn"
        },
        "front_loaded_density": {
          "key": "front_loaded_density",
          "name": "Key Facts First",
          "score": 7.0,
          "frontLoadedSections": 4,
          "totalSections": 6,
          "verdict": "warn"
        },
        "outbound_citations": {
          "key": "outbound_citations",
          "name": "Links to Sources",
          "score": 6.5,
          "externalLinks": 3,
          "verdict": "warn"
        },
        "semantic_cohesion": {
          "key": "semantic_cohesion",
          "name": "Topic Focus",
          "score": 8.0,
          "verdict": "pass"
        },
        "pronoun_entity_ratio": {
          "key": "pronoun_entity_ratio",
          "name": "Clear Subjects",
          "score": 7.5,
          "problematicParagraphs": 2,
          "totalParagraphs": 12,
          "verdict": "warn"
        },
        "heading_cleanliness": {
          "key": "heading_cleanliness",
          "name": "Heading Structure",
          "score": 7.5,
          "h1Count": 1,
          "h2Count": 5,
          "verdict": "pass"
        },
        "table_list_density": {
          "key": "table_list_density",
          "name": "Tables and Lists",
          "score": 6.0,
          "verdict": "warn"
        },
        "json_ld_schema": {
          "key": "json_ld_schema",
          "name": "Schema Markup",
          "score": 10,
          "verdict": "pass"
        },
        "metadata_quality": {
          "key": "metadata_quality",
          "name": "Meta Tags",
          "score": 7.0,
          "verdict": "warn"
        },
        "metadata_freshness": {
          "key": "metadata_freshness",
          "name": "Freshness",
          "score": 5.0,
          "publishedDate": "2026-01-15",
          "verdict": "warn"
        },
        "temporal_density": {
          "key": "temporal_density",
          "name": "Recent References",
          "score": 6.0,
          "temporalReferences": 4,
          "verdict": "warn"
        },
        "content_repetition": {
          "key": "content_repetition",
          "name": "Content Repetition",
          "score": 8.0,
          "variedWordingPct": 74.2,
          "duplicateSentencePct": 0,
          "uniqueWordPct": 48,
          "uniqueTokens": 960,
          "totalTokens": 2000,
          "verdict": "pass"
        },
        "https": { "key": "https", "name": "HTTPS Security", "score": 18, "verdict": "pass" },
        "robots_txt": {
          "key": "robots_txt",
          "name": "AI Access Rules",
          "score": 18,
          "aiCrawlersAllowed": true,
          "blockedBots": [],
          "verdict": "pass"
        },
        "xml_sitemap": {
          "key": "xml_sitemap",
          "name": "Site Map",
          "score": 6.0,
          "found": true,
          "isAccessibleAndValid": true,
          "verdict": "warn"
        }
      }
    },
    "recommendations": [
      {
        "priority": "high",
        "category": "content",
        "title": "Add more statistics and data points",
        "description": "Pages with 3+ cited statistics are 2.4x more likely to be referenced by AI."
      }
    ],
    "fixChecklist": [
      {
        "severity": "high",
        "category": "content",
        "metric": "Entity-to-Token Ratio",
        "problem": "Low ratio of concrete facts to filler text.",
        "fix": "Add specific statistics, names, and dates in the first two paragraphs."
      }
    ],
    "locked": []
  }
}
```

**Response — full scope, Free key (200, score-only + `locked` manifest):**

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
        "entity_ratio": {
          "key": "entity_ratio",
          "name": "Facts & Details",
          "score": 7.2,
          "wordCount": 1995,
          "verdict": "pass"
        },
        "https": { "key": "https", "name": "HTTPS Security", "score": 18, "verdict": "pass" }
      }
    },
    "recommendations": [],
    "fixChecklist": null,
    "locked": ["recommendations", "fixChecklist", "contentDetail"]
  }
}
```

All check scores and verdicts are open on every plan — only recommendations, the fix
checklist, and extracted content text (`contentDetail`) are stripped for Free keys.
Upgrading the account, or unlocking this domain via the web app's first-full-report
grant, removes the corresponding entries from `locked` on subsequent calls.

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
        "entity_ratio": {
          "key": "entity_ratio",
          "name": "Facts & Details",
          "score": 7.2,
          "wordCount": 1995,
          "verdict": "pass"
        },
        "fluff_penalty": {
          "key": "fluff_penalty",
          "name": "Filler Words",
          "score": 9.0,
          "verdict": "pass"
        },
        "sentence_density": {
          "key": "sentence_density",
          "name": "Detail Per Sentence",
          "score": 6.5,
          "highPct": 32,
          "verdict": "warn"
        },
        "front_loaded_density": {
          "key": "front_loaded_density",
          "name": "Key Facts First",
          "score": 7.0,
          "frontLoadedSections": 4,
          "totalSections": 6,
          "verdict": "warn"
        },
        "outbound_citations": {
          "key": "outbound_citations",
          "name": "Links to Sources",
          "score": 6.5,
          "externalLinks": 3,
          "verdict": "warn"
        },
        "semantic_cohesion": {
          "key": "semantic_cohesion",
          "name": "Topic Focus",
          "score": 8.0,
          "verdict": "pass"
        },
        "pronoun_entity_ratio": {
          "key": "pronoun_entity_ratio",
          "name": "Clear Subjects",
          "score": 7.5,
          "problematicParagraphs": 2,
          "totalParagraphs": 12,
          "verdict": "warn"
        },
        "heading_cleanliness": {
          "key": "heading_cleanliness",
          "name": "Heading Structure",
          "score": 7.5,
          "h1Count": 1,
          "h2Count": 5,
          "verdict": "pass"
        },
        "table_list_density": {
          "key": "table_list_density",
          "name": "Tables and Lists",
          "score": 6.0,
          "verdict": "warn"
        },
        "json_ld_schema": {
          "key": "json_ld_schema",
          "name": "Schema Markup",
          "score": 10,
          "verdict": "pass"
        },
        "metadata_quality": {
          "key": "metadata_quality",
          "name": "Meta Tags",
          "score": 7.0,
          "verdict": "warn"
        },
        "metadata_freshness": {
          "key": "metadata_freshness",
          "name": "Freshness",
          "score": 5.0,
          "verdict": "warn"
        },
        "temporal_density": {
          "key": "temporal_density",
          "name": "Recent References",
          "score": 6.0,
          "temporalReferences": 4,
          "verdict": "warn"
        },
        "content_repetition": {
          "key": "content_repetition",
          "name": "Content Repetition",
          "score": 8.0,
          "variedWordingPct": 74.2,
          "duplicateSentencePct": 0,
          "uniqueWordPct": 48,
          "uniqueTokens": 960,
          "totalTokens": 2000,
          "verdict": "pass"
        },
        "tone_alignment": {
          "key": "tone_alignment",
          "name": "Writing Style Match",
          "score": 5,
          "dominantTone": "technical",
          "suitability": "good",
          "verdict": "warn"
        }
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
        "https": { "key": "https", "name": "HTTPS Security", "score": 18, "verdict": "pass" },
        "robots_txt": {
          "key": "robots_txt",
          "name": "AI Access Rules",
          "score": 18,
          "aiCrawlersAllowed": true,
          "blockedBots": [],
          "verdict": "pass"
        },
        "waf_detection": {
          "key": "waf_detection",
          "name": "Firewall",
          "score": 15,
          "wafDetected": false,
          "verdict": "pass"
        },
        "ttfb": {
          "key": "ttfb",
          "name": "Loading Speed",
          "score": 9.0,
          "ms": 180,
          "verdict": "pass"
        },
        "xml_sitemap": {
          "key": "xml_sitemap",
          "name": "Site Map",
          "score": 6.0,
          "found": true,
          "isAccessibleAndValid": true,
          "verdict": "warn"
        },
        "ai_meta_directives": {
          "key": "ai_meta_directives",
          "name": "Meta Tags Restrictions",
          "score": 8,
          "noai": false,
          "noindex": false,
          "verdict": "pass"
        },
        "html_size": {
          "key": "html_size",
          "name": "Page Size",
          "score": 7,
          "bytes": 45200,
          "verdict": "pass"
        },
        "paywall": {
          "key": "paywall",
          "name": "Paywall Block",
          "score": 5,
          "detected": false,
          "verdict": "pass"
        },
        "llm_txt": {
          "key": "llm_txt",
          "name": "LLM File",
          "score": 4,
          "isPresent": true,
          "blocksLLMs": false,
          "verdict": "pass"
        },
        "alt_text": {
          "key": "alt_text",
          "name": "Image Descriptions",
          "score": 3,
          "verdict": "pass"
        },
        "internal_links": {
          "key": "internal_links",
          "name": "Internal Links",
          "score": 2,
          "verdict": "pass"
        }
      }
    },
    "recommendations": [
      {
        "priority": "medium",
        "category": "crawlability",
        "title": "Update sitemap lastmod dates",
        "description": "Stale lastmod dates reduce crawl priority for AI bots."
      }
    ],
    "fixChecklist": [
      {
        "severity": "medium",
        "category": "crawlability",
        "metric": "Site Map",
        "problem": "Sitemap lastmod dates are stale.",
        "fix": "Regenerate the sitemap on publish so lastmod reflects the true update time."
      }
    ],
    "locked": []
  }
}
```

The `content` and `crawlability` scope shapes carry the same `locked` array (and the
same Free-key stripping behavior shown above) — omitted here for brevity.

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
    "reports": { "used": 0, "limit": null, "remaining": null },
    "apiCredits": { "used": 87, "limit": 500, "remaining": 413 }
  }
}
```

`reports` reflects the web-UI scan model: unlimited under the pivot, so `limit` and
`remaining` are always `null`. `apiCredits` is the real allowance check — a flat
monthly count of `POST /api/v1/analyze` calls against the plan's limit (Free 25, Pro
500, Agency 3,000; Internal `null`/unlimited), with no scope weighting. There is no
`overage` field — overage packs are a post-Phase-1 add-on (§8 of the pricing pivot
design doc), not yet implemented.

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
        "description": "What to analyze. 'full' = everything (default). 'content' = content quality only (Facts & Details, Filler Words, Detail Per Sentence, Key Facts First, Links to Sources, Topic Focus, Clear Subjects, Heading Structure, Tables and Lists, Schema Markup, Meta Tags, Freshness, Recent References, Word Variety, Content Repetition). 'crawlability' = technical checks only (HTTPS Security, AI Access Rules, Firewall, Loading Speed, Site Map, Meta Tags Restrictions, Page Size, Paywall Block, LLM File, Image Descriptions, Internal Links).",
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
      "text": "## AI Readiness Report: example.com\n\n**Overall Score: 78/100**\n\n### Content: 71/100\n- Facts & Details (7.2) ✅\n- Filler Words (9.0) ✅\n- Detail Per Sentence: 32% high-density (6.5) ⚠️\n- Links to Sources: 3 external links (6.5) ⚠️\n- Topic Focus (8.0) ✅\n- Heading Structure: H1×1, H2×5 (7.5) ✅\n\n### Crawlability: 85/100\n- HTTPS Security ✅\n- AI Access Rules: AI crawlers allowed ✅\n- Site Map: Found & valid ⚠️\n- Firewall: No blocking ✅\n\n### Top Recommendations:\n1. **Add more data points** — pages with 3+ statistics are cited 2.4x more\n2. **Update sitemap lastmod dates** — stale dates reduce crawl priority\n3. **Add FAQ schema** — direct answer markup improves AI citation rate"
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

As shipped, rate limiting and monthly quotas are two separate, simpler mechanisms
than this draft originally proposed — no per-plan rate-limit tiers, no concurrency
caps, and no credit weighting by scope.

### Rate Limits (flat, not tiered by plan)

| Scope                                | Limit            | Keyed by                             |
| ------------------------------------ | ---------------- | ------------------------------------ |
| All authenticated `/api/v1/*` routes | 60 requests/min  | API key ID (falls back to client IP) |
| `GET /api/v1/ping` (no auth)         | 120 requests/min | Client IP                            |

There is no separate concurrency cap or burst allowance, and the limit does not vary
by plan — Free, Pro, and Agency keys all get the same 60 req/min. `X-RateLimit-*`
headers are returned on every response (`server/routes/apiV1.ts`).

### Monthly Quotas (from `shared/plans.ts`)

| Plan     | API calls/month | Response shape                     |
| -------- | --------------- | ---------------------------------- |
| Free     | 25              | Score-only, with `locked` manifest |
| Pro      | 500             | Full                               |
| Agency   | 3,000           | Full                               |
| Internal | Unlimited       | Full                               |

- Every `POST /api/v1/analyze` call counts once against the monthly allowance,
  regardless of `scope` — there is no half-credit weighting.
- Read endpoints (`GET /reports`, `GET /status`, `GET /usage`) don't count against
  the monthly allowance, only against the flat per-minute rate limit above.
- When the allowance is exhausted: `402 CREDITS_EXHAUSTED` with `used`/`limit` in
  `error.details` (no silent degradation).
- Overage packs ($5 per 1,000 calls, per the pricing pivot design doc §2) are a
  post-Phase-1 add-on and are **not implemented** — there is currently no way to
  buy extra calls mid-period.

### Implementation

- In-memory sliding window via `express-rate-limit` (not Redis-backed — fine at
  current scale since each app instance enforces its own window; revisit if the
  API tier scales past a single instance without sticky routing)
- Monthly quota is computed on read from `api_usage_log` row counts within the
  user's billing-anniversary month (`server/services/usageService.ts`), not a
  running counter column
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

- > 5% error rate → alert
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

### Content Metrics (15 sub-metrics + 2 modifiers)

| Registry Key           | Display Name        | Category          | Weight in Category |
| ---------------------- | ------------------- | ----------------- | ------------------ |
| `entity_ratio`         | Facts & Details     | Density (32%)     | 30%                |
| `fluff_penalty`        | Filler Words        | Density (32%)     | 25%                |
| `sentence_density`     | Detail Per Sentence | Density (32%)     | 25%                |
| `front_loaded_density` | Key Facts First     | Density (32%)     | 20%                |
| `outbound_citations`   | Links to Sources    | Factuality (25%)  | 35%                |
| `semantic_cohesion`    | Topic Focus         | Factuality (25%)  | 35%                |
| `pronoun_entity_ratio` | Clear Subjects      | Factuality (25%)  | 30%                |
| `heading_cleanliness`  | Heading Structure   | Structure (20%)   | 35%                |
| `table_list_density`   | Tables and Lists    | Structure (20%)   | 30%                |
| `json_ld_schema`       | Schema Markup       | Structure (20%)   | 20%                |
| `metadata_quality`     | Meta Tags           | Structure (20%)   | 15%                |
| `metadata_freshness`   | Freshness           | Freshness (13%)*  | 67%                |
| `temporal_density`     | Recent References   | Freshness (13%)*  | 33%                |
| `content_repetition`   | Content Repetition  | Originality (13%) | 50%                |
| `ai_text`              | AI Text             | Originality (13%) | 50%                |
| `author_bonus`         | Author Info         | Modifier          | +0 to +0.5         |
| `tone_alignment`       | Writing Style Match | Modifier          | ×0.99 to ×1.01     |

The AI rates the tone in words (`suitability`: excellent, good, fair or poor) and gives no number, so the `score` of `tone_alignment` is always 5 and its `verdict` is always `warn`.

*Freshness is excluded for homepages and non-article page types (Product, FAQ, etc.)

### Crawlability Metrics (11 scored sub-metrics)

`robots_txt` has `accessUnverified: true` when robots.txt could not be read or checked. `aiCrawlersAllowed` is then `true` for "not known". `llm_txt` has the same field when /llms.txt could not be checked: `isPresent` is then `false` for "not known". The field is left out when the file was checked.

| Registry Key         | Display Name           | Max Points |
| -------------------- | ---------------------- | ---------- |
| `https`              | HTTPS Security         | 18         |
| `robots_txt`         | AI Access Rules        | 18         |
| `waf_detection`      | Firewall               | 15         |
| `ttfb`               | Loading Speed          | 10         |
| `xml_sitemap`        | Site Map               | 10         |
| `ai_meta_directives` | Meta Tags Restrictions | 8          |
| `html_size`          | Page Size              | 7          |
| `paywall`            | Paywall Block          | 5          |
| `llm_txt`            | LLM File               | 4          |
| `alt_text`           | Image Descriptions     | 3          |
| `internal_links`     | Internal Links         | 2          |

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
  "name": "Facts & Details",
  "score": 7.2,
  "verdict": "pass"
}
```

This way external integrations use `key` (stable, never changes) while display `name` can be updated freely.

### Deprecated Metrics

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
const headers = { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' };

// Synchronous (wait for completion)
const resp = await fetch(`${BASE}/analyze`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ url: 'https://example.com', options: { waitForCompletion: true } }),
});
const { data } = await resp.json();
console.log(`Score: ${data.scores.overall}/100`);
```
