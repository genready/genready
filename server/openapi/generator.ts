/**
 * OpenAPI spec generator — auto-generates from Zod schemas.
 *
 * Usage:
 *   - Import `generateOpenAPIDocument()` at runtime for live Swagger UI
 *   - Run `npm run openapi:generate` to write openapi.yaml as a static artifact
 */
import {
  OpenAPIRegistry,
  OpenApiGeneratorV31,
  extendZodWithOpenApi,
} from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { MAX_SITE_ANALYSIS_PAGES, PLANS, PUBLIC_PLAN_NAMES } from '@shared/plans';

/** "Free 100, Pro 2,000, Agency 10,000, Agency 25,000, Agency 50,000", from the plan table. */
const ALLOWANCES = [
  ...new Set(
    PUBLIC_PLAN_NAMES.map(
      (key) => `${PLANS[key].label} ${(PLANS[key].apiCallsPerMonth ?? 0).toLocaleString('en-US')}`,
    ),
  ),
].join(', ');
import { findingSchema } from '@shared/findings/contract';
import { AiBotViewSchema } from './aiBotSchemas';
import { OVERVIEW_RANGES } from '@shared/aiVisibilityTypes';
import { VisibilityResultsSchema } from './visibilitySchemas';
import { ownAddress } from '../utils/ownAddress';
import { pricingHint } from '../utils/pricingHint';
import { selfHostSpec } from './selfHostSpec';
import { isSelfHosted } from '../selfHost/mode';
import { agencyPlanText } from '../ee/errors';
import { CLOUD_ADDRESS } from '@shared/selfHost';

extendZodWithOpenApi(z);

// ── Reusable Schemas ──────────────────────────────────────────────────────

const registry = new OpenAPIRegistry();

// -- Auth --
const bearerAuth = registry.registerComponent('securitySchemes', 'BearerApiKey', {
  type: 'http',
  scheme: 'bearer',
  description: `API key authentication. Obtain a key from the GenReady dashboard.
Keys use the format \`gr_live_<32chars>\`.

Example: \`Authorization: Bearer gr_live_abc123...\``,
});

// -- Meta / Envelope --
const MetaSchema = z
  .object({
    requestId: z.string().openapi({ example: 'req_a1b2c3d4e5f6g7h8i9j0' }),
    timestamp: z.string().datetime(),
  })
  .openapi('Meta');

const ApiErrorSchema = z
  .object({
    code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
    message: z.string().openapi({ example: 'Invalid request body' }),
    details: z
      .record(z.unknown())
      .optional()
      .openapi({
        description:
          'Additional error context. On `VALIDATION_ERROR` responses this includes `issues[]` — every failing field, not just the first — so callers can fix a bad request in one round-trip. Each issue has `field` (dotted path, or `(root)`), `message`, and `code` (the underlying Zod issue code, e.g. `invalid_type`, `too_small`, `invalid_enum_value`).',
        example: {
          issues: [
            { field: 'url', message: 'URL is required', code: 'too_small' },
            {
              field: 'options.waitForCompletion',
              message: 'Expected boolean, received string',
              code: 'invalid_type',
            },
          ],
        },
      }),
  })
  .openapi('ApiError');

function envelope(dataSchema?: z.ZodTypeAny) {
  const shape: Record<string, z.ZodTypeAny> = {
    meta: MetaSchema,
  };
  if (dataSchema) {
    shape.data = dataSchema;
  }
  shape.error = ApiErrorSchema.optional();
  return z.object(shape);
}

function errorEnvelope(code: string, message: string) {
  return envelope().openapi({
    example: {
      meta: { requestId: 'req_example', timestamp: '2026-01-01T00:00:00.000Z' },
      error: { code, message },
    },
  });
}

/** A 429 that carries `Retry-After` and `details.retryAfterSeconds`. */
function rateLimitedWithRetry(what: string) {
  return {
    description: `${what} Wait \`Retry-After\` seconds (also in \`error.details.retryAfterSeconds\`).`,
    headers: {
      'Retry-After': {
        description: 'Seconds until the limit resets',
        schema: { type: 'integer' as const, example: 1800 },
      },
    },
    content: {
      'application/json': {
        schema: errorEnvelope('RATE_LIMITED', 'Too many requests. Try again later.'),
      },
    },
  };
}

// -- Rate-limit headers (reusable) --
const rateLimitHeaders = {
  'X-RateLimit-Limit': {
    description: 'Maximum requests per minute for this API key',
    schema: { type: 'integer' as const, example: 60 },
  },
  'X-RateLimit-Remaining': {
    description: 'Remaining requests in the current window',
    schema: { type: 'integer' as const, example: 58 },
  },
  'X-RateLimit-Reset': {
    description: 'Unix timestamp when the rate limit window resets',
    schema: { type: 'integer' as const, example: 1710658800 },
  },
};

// -- Credit headers (POST /analyze only) --
const creditHeaders = {
  'X-Credits-Limit': {
    description: `Monthly API call allowance for this key's plan (${ALLOWANCES}). Absent entirely on unlimited plans (e.g. Internal) — do not treat a missing header as zero.`,
    schema: { type: 'string' as const, example: '500' },
  },
  'X-Credits-Remaining': {
    description:
      'Calls remaining in the current billing period, accounting for the request currently being served. Absent entirely on unlimited plans.',
    schema: { type: 'string' as const, example: '499' },
  },
};

// -- Common error responses --
const commonErrorResponses = {
  400: {
    description: 'Invalid request',
    content: {
      'application/json': { schema: errorEnvelope('VALIDATION_ERROR', 'Invalid request body') },
    },
  },
  401: {
    description: 'Missing or invalid API key',
    content: {
      'application/json': {
        schema: errorEnvelope('UNAUTHORIZED', 'Missing or invalid Authorization header'),
      },
    },
  },
  429: {
    description: 'Rate limit exceeded',
    content: {
      'application/json': {
        schema: errorEnvelope('RATE_LIMITED', 'Too many requests. Please slow down.'),
      },
    },
  },
  500: {
    description: 'Internal server error',
    content: {
      'application/json': {
        schema: errorEnvelope('INTERNAL_ERROR', 'An unexpected error occurred'),
      },
    },
  },
};

// -- Domain Schemas --

const AnalyzeRequestSchema = z
  .object({
    url: z.string().url().openapi({
      description: 'The URL to analyze',
      example: 'https://example.com/blog/ai-readiness',
    }),
    scope: z.enum(['full', 'content', 'crawlability']).default('full').openapi({
      description:
        'What to analyze:\n- `full` — Content + Crawlability + AI analysis (default)\n- `content` — Content quality only\n- `crawlability` — Technical crawlability only\n\nEvery call counts once against your monthly allowance regardless of scope — there is no per-scope weighting.',
    }),
    options: z
      .object({
        waitForCompletion: z.boolean().default(false).openapi({
          description:
            'If true, blocks until analysis completes (up to 90s). Otherwise returns 202 immediately.',
        }),
      })
      .default({})
      .optional(),
  })
  .openapi('AnalyzeRequest');

const AnalyzeAcceptedSchema = z
  .object({
    reportId: z.string().uuid(),
    scope: z.enum(['full', 'content', 'crawlability']),
    status: z.enum(['queued', 'analyzing']),
    estimatedSeconds: z
      .number()
      .int()
      .optional()
      .openapi({ description: 'Estimated time to completion in seconds' }),
    statusUrl: z.string().openapi({ example: '/api/v1/reports/{id}/status' }),
    reportUrl: z.string().openapi({ example: '/api/v1/reports/{id}' }),
    message: z
      .string()
      .optional()
      .openapi({ description: 'Present when analysis timed out in sync mode' }),
  })
  .openapi('AnalyzeAccepted');

const MetricDetailSchema = z
  .object({
    key: z.string().openapi({ example: 'entity_ratio' }),
    name: z.string().openapi({ example: 'Entity-to-Token Ratio' }),
    score: z.number().openapi({
      description:
        'The score of the metric. For `tone_alignment` it is always 5, and so is its verdict (`warn`): the AI rates the tone in words, see `suitability`.',
    }),
    verdict: z.enum(['pass', 'warn', 'fail', 'optimal']),
    value: z.unknown().openapi({ description: 'Raw metric value (type varies by metric)' }),
    aiCrawlersAllowed: z.boolean().optional().openapi({
      description:
        '`robots_txt` only. `false` when robots.txt blocks an AI search or assistant bot. Also `true` when the access is not known: read `accessUnverified`.',
    }),
    accessUnverified: z.boolean().optional().openapi({
      description:
        '`robots_txt` and `llm_txt` only. `true` when the file could not be read or checked, so `aiCrawlersAllowed` or `isPresent` is not a result. Left out when the file was checked.',
    }),
    dominantTone: z.string().optional().openapi({
      description:
        '`tone_alignment` only. The tone that the AI found, such as `formal` or `technical`. `informational` when the report has no AI tone result.',
    }),
    suitability: z.enum(['excellent', 'good', 'fair', 'poor']).optional().openapi({
      description:
        '`tone_alignment` only. How well the tone fits the readers of the page, as the AI rates it. Left out when the report has no rating.',
    }),
  })
  .passthrough()
  .openapi('MetricDetail');

const RecommendationSchema = z
  .object({
    priority: z.enum(['high', 'medium', 'low']),
    category: z.enum(['content', 'crawlability']),
    title: z.string(),
    description: z.string(),
  })
  .openapi('Recommendation');

const FindingSchema = findingSchema.openapi('Finding', {
  description:
    'One problem found on a page or site, in the versioned Finding contract. `id` and `fingerprint` are stable across scans, so an agent can track a finding from scan to fix to verification. `state` appears once the finding has been stored.',
});

const ReportSchema = z
  .object({
    reportId: z.string().uuid(),
    url: z.string().url(),
    scope: z.enum(['full', 'content', 'crawlability']),
    status: z.literal('completed'),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime(),
    scores: z
      .object({
        overall: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .openapi({ description: 'Overall AI readiness score (full scope only)' }),
        content: z.number().min(0).max(100).optional(),
        crawlability: z.number().min(0).max(100).optional(),
        details: z.record(MetricDetailSchema).optional(),
        agentReadiness: z
          .object({
            detectedCount: z.number().int(),
            bonusPoints: z.number(),
            standards: z.record(
              z.object({
                key: z.string(),
                name: z.string(),
                status: z.string().openapi({ example: 'not_detected' }),
                message: z.string(),
                details: z.record(z.unknown()).optional(),
              }),
            ),
          })
          .optional()
          .openapi({
            description:
              'Agent-facing standards found on the page (MCP server card, A2A agent card, webMCP, markdown for agents, Content Signals and more). Full scope only.',
          }),
      })
      .optional(),
    findings: z.array(FindingSchema).optional().openapi({
      description:
        'The fix checklist as Finding objects, with stable ids an agent can pass to `POST /api/v1/findings/verify`.',
    }),
    recommendations: z.array(RecommendationSchema).optional().openapi({
      description:
        'The ten most severe items of `fixChecklist`, as short title and description pairs.',
    }),
    fixChecklist: z.array(z.record(z.unknown())).nullable().optional().openapi({
      description:
        'Prioritized fix items (severity, category, metric, problem, fix) derived from the report. Included on every plan.',
    }),
    locked: z
      .array(z.string())
      .optional()
      .openapi({
        description:
          'Report section IDs withheld from this response because the API key\'s plan doesn\'t include them. Free-tier keys get the scores and the fix checklist, and this manifest names what a paid key returns in addition (`["contentDetail"]`: the text that we extract from the page). Paid-plan keys receive full responses (`locked: []`). The section → feature mapping lives in `shared/reportSections.ts`.',
        example: ['contentDetail'],
      }),
    aiView: z
      .object({
        markdown: z.string().nullable().openapi({
          description:
            'The page as an AI crawler reads it, in markdown. Cut at 200,000 characters.',
        }),
        markdownTruncated: z.boolean(),
        screenshotUrl: z.string().nullable().openapi({
          description: 'Absolute URL of the screenshot of the page, as a person sees it.',
        }),
        jsGap: z
          .object({
            gapPercent: z.number().nullable(),
            isJavascriptRendered: z.boolean(),
            detectedFramework: z.string().nullable(),
          })
          .nullable()
          .openapi({ description: 'How much of the page needs JavaScript to appear.' }),
      })
      .optional()
      .openapi({
        description:
          'How AI sees the page: the screenshot, the markdown, and the JavaScript gap. Present on full-scope reports for every plan, Free included.',
      }),
  })
  .openapi('Report');

const ReportStatusSchema = z
  .object({
    reportId: z.string().uuid(),
    scope: z.enum(['full', 'content', 'crawlability']),
    status: z.enum(['queued', 'analyzing', 'completed', 'failed']),
    progress: z
      .number()
      .int()
      .min(0)
      .max(100)
      .openapi({ description: 'Estimated completion percentage' }),
    steps: z.record(z.enum(['pending', 'in_progress', 'completed'])).openapi({
      example: {
        fetch: 'completed',
        content_analysis: 'in_progress',
        crawlability_check: 'pending',
        ai_analysis: 'pending',
      },
    }),
  })
  .openapi('ReportStatus');

const ReportCancelledSchema = z
  .object({
    reportId: z.string().uuid(),
    status: z.literal('cancelled'),
    message: z.string().openapi({ example: 'Analysis cancelled.' }),
  })
  .openapi('ReportCancelled');

const ReportSummarySchema = z
  .object({
    reportId: z.string().uuid(),
    url: z.string().url(),
    status: z.string(),
    scores: z
      .object({
        overall: z.number().nullable().optional(),
        content: z.number().nullable().optional(),
        crawlability: z.number().nullable().optional(),
      })
      .optional()
      .openapi({ description: 'Scores are null while a report runs and when it failed.' }),
    createdAt: z.string().datetime(),
  })
  .openapi('ReportSummary');

const PaginationSchema = z
  .object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
    hasMore: z.boolean().optional(),
  })
  .openapi('Pagination');

const UsageDataSchema = z
  .object({
    plan: z.string().openapi({ example: 'pro' }),
    billingPeriod: z.object({
      start: z.string().datetime(),
      end: z.string().datetime(),
    }),
    reports: z
      .object({
        used: z.number().int(),
        limit: z.number().int().nullable(),
        remaining: z.number().int().nullable(),
      })
      .openapi({
        description:
          'Web-UI scans have no monthly plan limit, so `limit` and `remaining` are null. A daily fair-use cap applies to the Free plan only.',
      }),
    apiCredits: z
      .object({
        used: z.number().int(),
        limit: z.number().int().nullable(),
        remaining: z.number().int().nullable(),
      })
      .openapi({
        description: `Null \`limit\` and \`remaining\` mean unlimited. Monthly count of POST /api/v1/analyze calls vs. the plan's allowance (${ALLOWANCES}; Internal unlimited). Every call counts once regardless of scope — there is no per-scope weighting or overage billing yet. A site analysis uses no credits.`,
      }),
  })
  .openapi('UsageData');

// Mirrors KNOWN_WEBHOOK_EVENTS in server/services/webhookService.ts.
const webhookEventEnum = z
  .enum(['report.completed', 'report.failed', 'finding.regressed'])
  .openapi('WebhookEvent');

const WebhookReportCompletedPayloadSchema = z
  .object({
    event: z.literal('report.completed'),
    reportId: z.string().uuid(),
    url: z.string().url(),
    scope: z.enum(['full', 'content', 'crawlability']),
    scores: z.object({
      overall: z.number().nullable(),
      content: z.number().nullable(),
      crawlability: z.number().nullable(),
    }),
    reportUrl: z.string().openapi({ example: `${ownAddress()}/api/v1/reports/{id}` }),
    timestamp: z.string().datetime(),
  })
  .openapi('WebhookReportCompletedPayload');

const WebhookReportFailedPayloadSchema = z
  .object({
    event: z.literal('report.failed'),
    reportId: z.string().uuid(),
    url: z.string().url(),
    scope: z.enum(['full', 'content', 'crawlability']),
    error: z.string().openapi({ example: 'Failed to fetch URL: timeout after 30s' }),
    timestamp: z.string().datetime(),
  })
  .openapi('WebhookReportFailedPayload');

const WebhookFindingRegressedPayloadSchema = z
  .object({
    event: z.literal('finding.regressed'),
    scope: z.enum(['report', 'site_analysis']),
    reportId: z.string().uuid().optional().openapi({ description: 'Set when scope is report' }),
    siteAnalysisId: z
      .string()
      .uuid()
      .optional()
      .openapi({ description: 'Set when scope is site_analysis' }),
    reportUrl: z.string().url(),
    url: z.string().url(),
    count: z.number().int(),
    findings: z.array(
      z.object({
        id: z.string(),
        ruleId: z.string(),
        metric: z.string(),
        severity: z.enum(['critical', 'high', 'medium', 'low']),
      }),
    ),
    timestamp: z.string().datetime(),
  })
  .openapi('WebhookFindingRegressedPayload');

// The generator only collects components it meets in paths, so the payloads
// that only webhooks reference must be registered explicitly.
registry.register('WebhookReportCompletedPayload', WebhookReportCompletedPayloadSchema);
registry.register('WebhookReportFailedPayload', WebhookReportFailedPayloadSchema);
registry.register('WebhookFindingRegressedPayload', WebhookFindingRegressedPayloadSchema);

const webhookAck = { 200: { description: 'Any 2xx acknowledges the delivery.' } };
const signatureNote =
  'Signed with HMAC-SHA256 over `<X-GenReady-Timestamp>.<raw body>` using the webhook secret, sent as `X-GenReady-Signature: sha256=<hex>`. Reject deliveries whose timestamp is more than 5 minutes old. Failed deliveries are retried 3 times, after about 30 s, 2 min and 10 min.';

registry.registerWebhook({
  method: 'post',
  path: 'report.completed',
  operationId: 'onReportCompleted',
  summary: 'A report finished',
  description: signatureNote,
  request: {
    body: { content: { 'application/json': { schema: WebhookReportCompletedPayloadSchema } } },
  },
  responses: webhookAck,
});
registry.registerWebhook({
  method: 'post',
  path: 'report.failed',
  operationId: 'onReportFailed',
  summary: 'A report failed',
  description: signatureNote,
  request: {
    body: { content: { 'application/json': { schema: WebhookReportFailedPayloadSchema } } },
  },
  responses: webhookAck,
});
registry.registerWebhook({
  method: 'post',
  path: 'finding.regressed',
  operationId: 'onFindingRegressed',
  summary: 'A finding that was verified fixed is failing again',
  description: `Fires only for findings a previous verification proved fixed, never on a first scan. ${signatureNote}`,
  request: {
    body: { content: { 'application/json': { schema: WebhookFindingRegressedPayloadSchema } } },
  },
  responses: webhookAck,
});

const WebhookSchema = z
  .object({
    id: z.string().uuid(),
    apiKeyId: z.string().uuid(),
    url: z.string().url(),
    secret: z.string().openapi({ example: 'whsec_****', description: 'Masked after creation' }),
    events: z.array(webhookEventEnum),
    active: z.boolean(),
    failCount: z.number().int(),
    lastDeliveryAt: z.string().datetime().nullable(),
    lastDeliveryStatus: z.number().int().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .openapi('Webhook');

const WebhookWithSecretSchema = WebhookSchema.extend({
  secret: z.string().openapi({
    example: 'whsec_a1b2c3d4e5f6...',
    description: 'The signing secret — shown only at creation. Store securely.',
  }),
}).openapi('WebhookWithSecret');

const WebhookCreateSchema = z
  .object({
    url: z.string().url().openapi({
      description: 'HTTPS URL to receive webhook POST requests',
      example: 'https://your-app.com/hooks/genready',
    }),
    events: z
      .array(webhookEventEnum)
      .min(1)
      .default(['report.completed'])
      .openapi({
        description:
          'Events to subscribe to — at least one required. Exactly two events exist:\n' +
          '- `report.completed` — an analysis finished successfully. Payload: `WebhookReportCompletedPayload` (`event`, `reportId`, `url`, `scope`, `scores`, `reportUrl`, `timestamp`).\n' +
          '- `report.failed` — an analysis failed. Payload: `WebhookReportFailedPayload` (`event`, `reportId`, `url`, `scope`, `error`, `timestamp`).',
      }),
  })
  .openapi('WebhookCreateRequest');

const WebhookUpdateSchema = z
  .object({
    url: z.string().url().optional(),
    events: z.array(webhookEventEnum).min(1).optional().openapi({
      description:
        'Replaces the subscribed events entirely. Same two-value enum as webhook creation: `report.completed`, `report.failed`.',
    }),
    active: z.boolean().optional(),
  })
  .openapi('WebhookUpdateRequest');

const WebhookDeliverySchema = z
  .object({
    id: z.number().int(),
    event: webhookEventEnum,
    reportId: z.string().uuid(),
    statusCode: z.number().int(),
    responseBody: z.string().nullable(),
    attempt: z.number().int(),
    durationMs: z.number().int(),
    deliveredAt: z.string().datetime(),
  })
  .openapi('WebhookDelivery');

const DailyUsageSchema = z
  .object({
    days: z.array(
      z.object({
        date: z.string().openapi({ example: '2026-03-15' }),
        apiCalls: z.number().int(),
        reports: z.number().int(),
      }),
    ),
  })
  .openapi('DailyUsage');

// ── Register Paths ────────────────────────────────────────────────────────

// GET /ping
registry.registerPath({
  method: 'get',
  path: '/api/v1/ping',
  operationId: 'ping',
  tags: ['Health'],
  summary: 'Health check',
  description: 'Returns service status. No authentication required.',
  security: [],
  responses: {
    200: {
      description: 'Service is healthy',
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              status: z.string().openapi({ example: 'ok' }),
              version: z.string().openapi({ example: '1.0' }),
              timestamp: z.string().datetime(),
            }),
          ),
        },
      },
    },
    429: commonErrorResponses[429],
  },
});

// POST /analyze
registry.registerPath({
  method: 'post',
  path: '/api/v1/analyze',
  operationId: 'analyzeWebsite',
  tags: ['Analysis'],
  summary: 'Submit a URL for AI readiness analysis',
  description: `Submits a URL for analysis. By default returns immediately with a \`202 Accepted\` and a report ID
you can poll. Set \`options.waitForCompletion: true\` to block until the analysis finishes (up to 90s).

**Scopes:**
- \`full\` — Content + Crawlability + AI analysis (~25-40s)
- \`content\` — Content quality only (~15-25s)
- \`crawlability\` — Technical crawlability only (~10-15s)

Every call counts once against your monthly allowance regardless of scope (${ALLOWANCES} a month — see \`GET /api/v1/usage\`). Free-tier keys get the scores and the fix checklist, with a \`locked\` manifest for the rest; paid plans get full responses.

**Degraded sync:** the server caps how many \`waitForCompletion: true\` requests it will hold open concurrently. If that capacity is full when your request arrives, it silently degrades to the async flow — you get a \`202\` with a \`message\` noting the degradation instead of a blocking \`200\`. Always poll \`statusUrl\` as a fallback rather than assuming synchronous mode is guaranteed.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: AnalyzeRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Analysis completed (synchronous mode with `waitForCompletion: true`)',
      headers: { ...rateLimitHeaders, ...creditHeaders },
      content: { 'application/json': { schema: envelope(ReportSchema) } },
    },
    202: {
      description:
        'Analysis queued (async mode, default — or a degraded fallback when synchronous capacity was full; see `message` in the response body)',
      headers: { ...rateLimitHeaders, ...creditHeaders },
      content: { 'application/json': { schema: envelope(AnalyzeAcceptedSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    402: {
      description: 'Monthly API call allowance exhausted',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'CREDITS_EXHAUSTED',
            `You have used all ${PLANS.free.apiCallsPerMonth} API credits for this billing period. They reset on 2026-11-04.${pricingHint('For more, upgrade at')}`,
          ),
        },
      },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// GET /reports/{id}/status
registry.registerPath({
  method: 'get',
  path: '/api/v1/reports/{id}/status',
  operationId: 'getReportStatus',
  tags: ['Reports'],
  summary: 'Poll analysis progress',
  description: 'Returns the current status and step-by-step progress of a running analysis.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'Report status',
      headers: rateLimitHeaders,
      content: { 'application/json': { schema: envelope(ReportStatusSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    404: {
      description: 'Resource not found',
      content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Report not found') } },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// GET /reports/{id}
registry.registerPath({
  method: 'get',
  path: '/api/v1/reports/{id}',
  operationId: 'getReport',
  tags: ['Reports'],
  summary: 'Retrieve a completed report',
  description: `Returns the full analysis report. If the report is still in progress, returns \`202\` with status info.
If the analysis failed or was cancelled, returns \`422\` with \`ANALYSIS_FAILED\` or \`ANALYSIS_CANCELLED\`, so a polling client can stop.
Reports belonging to other users return \`404\` (not \`403\`) to prevent ID enumeration.`,
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'Completed report',
      headers: rateLimitHeaders,
      content: { 'application/json': { schema: envelope(ReportSchema) } },
    },
    202: {
      description: 'Report still in progress',
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              reportId: z.string().uuid(),
              status: z.enum(['queued', 'analyzing']),
              statusUrl: z.string(),
            }),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    404: {
      description: 'Resource not found',
      content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Report not found') } },
    },
    422: {
      description:
        'The analysis finished without a report: `ANALYSIS_FAILED` (the message says why) or `ANALYSIS_CANCELLED`. `error.details` carries `reportId` and `status`.',
      content: {
        'application/json': {
          schema: errorEnvelope('ANALYSIS_FAILED', 'No readable content was found on this page.'),
        },
      },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// Shared responses for the cancel endpoint and its deprecated DELETE alias —
// both are backed by the same handler and return identical shapes.
const cancelReportResponses = {
  200: {
    description: 'Report cancelled',
    content: { 'application/json': { schema: envelope(ReportCancelledSchema) } },
  },
  400: commonErrorResponses[400],
  401: commonErrorResponses[401],
  404: {
    description: 'Resource not found',
    content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Report not found') } },
  },
  409: {
    description: 'Report is not in a cancellable state (already completed, failed, or cancelled)',
    content: {
      'application/json': {
        schema: errorEnvelope(
          'NOT_CANCELLABLE',
          "Report cannot be cancelled — status is 'complete'",
        ),
      },
    },
  },
  429: commonErrorResponses[429],
  500: commonErrorResponses[500],
} as const;

// POST /reports/{id}/cancel
registry.registerPath({
  method: 'post',
  path: '/api/v1/reports/{id}/cancel',
  operationId: 'cancelReport',
  tags: ['Reports'],
  summary: 'Cancel an in-progress analysis',
  description:
    'Cancels a report that is still queued or analyzing. Only reports in a cancellable status ' +
    '(`queued`, `processing`, `fetching`, `rendering`, `analyzing_ai`) can be cancelled — anything ' +
    'else returns `409 NOT_CANCELLABLE`. This is the preferred endpoint; `DELETE /reports/{id}` is a ' +
    'deprecated alias with identical behavior.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: cancelReportResponses,
});

// DELETE /reports/{id} — deprecated alias for POST /reports/{id}/cancel
registry.registerPath({
  method: 'delete',
  path: '/api/v1/reports/{id}',
  operationId: 'deleteReport',
  tags: ['Reports'],
  summary: 'Cancel an in-progress analysis (deprecated)',
  description:
    'Deprecated alias for `POST /reports/{id}/cancel`, kept for existing clients. Identical ' +
    'request/response shape. Will be removed in v2 — switch to the POST endpoint.',
  deprecated: true,
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: cancelReportResponses,
});

// GET /reports
registry.registerPath({
  method: 'get',
  path: '/api/v1/reports',
  operationId: 'listReports',
  tags: ['Reports'],
  summary: 'List your reports',
  description: "Returns a paginated list of the authenticated user's analysis reports.",
  security: [{ [bearerAuth.name]: [] }],
  request: {
    query: z.object({
      page: z.coerce.number().int().min(1).default(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
      status: z.enum(['completed', 'failed', 'analyzing']).optional().openapi({
        description: 'Filter by report status',
      }),
      since: z.string().datetime().optional().openapi({
        description: 'ISO 8601 date — only reports created after this date',
      }),
      url: z.string().optional().openapi({
        description: 'Filter by analyzed URL (partial match)',
      }),
    }),
  },
  responses: {
    200: {
      description: 'Paginated list of reports',
      headers: rateLimitHeaders,
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              reports: z.array(ReportSummarySchema),
              pagination: PaginationSchema,
            }),
          ),
        },
      },
    },
    401: commonErrorResponses[401],
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// GET /usage
registry.registerPath({
  method: 'get',
  path: '/api/v1/usage',
  operationId: 'getUsage',
  tags: ['Usage'],
  summary: 'Current billing period usage',
  description: `Returns usage statistics for the current billing period: web-UI report counts (unlimited under the pivot model) and monthly API call consumption against the plan's allowance (${ALLOWANCES}).`,
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: {
      description: 'Usage statistics',
      headers: rateLimitHeaders,
      content: { 'application/json': { schema: envelope(UsageDataSchema) } },
    },
    401: commonErrorResponses[401],
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// GET /usage/daily
registry.registerPath({
  method: 'get',
  path: '/api/v1/usage/daily',
  operationId: 'getDailyUsage',
  tags: ['Usage'],
  summary: 'Daily usage breakdown',
  description: 'Returns daily API call and report counts for the current billing month.',
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: {
      description: 'Daily usage breakdown',
      headers: rateLimitHeaders,
      content: { 'application/json': { schema: envelope(DailyUsageSchema) } },
    },
    401: commonErrorResponses[401],
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// POST /webhooks
registry.registerPath({
  method: 'post',
  path: '/api/v1/webhooks',
  operationId: 'createWebhook',
  tags: ['Webhooks'],
  summary: 'Create a webhook endpoint',
  description: `Registers a webhook URL to receive event notifications. Three events are supported:
\`report.completed\` (analysis finished successfully), \`report.failed\` (analysis failed) and
\`finding.regressed\` (a finding confirmed fixed has come back) — see \`WebhookReportCompletedPayload\`,
\`WebhookReportFailedPayload\` and \`WebhookFindingRegressedPayload\` in the schema components for the
exact payload shape of each.
The webhook secret is returned **once** at creation — store it securely.
Payloads are signed with HMAC-SHA256 over \`<X-GenReady-Timestamp>.<raw body>\`, sent in the \`X-GenReady-Signature\` header.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: WebhookCreateSchema } },
    },
  },
  responses: {
    201: {
      description: 'Webhook created (secret shown once)',
      content: { 'application/json': { schema: envelope(WebhookWithSecretSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// GET /webhooks
registry.registerPath({
  method: 'get',
  path: '/api/v1/webhooks',
  operationId: 'listWebhooks',
  tags: ['Webhooks'],
  summary: 'List your webhooks',
  description:
    'Returns all webhook endpoints registered by the authenticated user. Secrets are masked.',
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: {
      description: 'List of webhooks',
      content: {
        'application/json': {
          schema: envelope(z.object({ webhooks: z.array(WebhookSchema) })),
        },
      },
    },
    401: commonErrorResponses[401],
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// PATCH /webhooks/{id}
registry.registerPath({
  method: 'patch',
  path: '/api/v1/webhooks/{id}',
  operationId: 'updateWebhook',
  tags: ['Webhooks'],
  summary: 'Update a webhook',
  description: 'Update the URL, subscribed events, or active status of a webhook.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      required: true,
      content: { 'application/json': { schema: WebhookUpdateSchema } },
    },
  },
  responses: {
    200: {
      description: 'Webhook updated',
      content: { 'application/json': { schema: envelope(WebhookSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    404: {
      description: 'Resource not found',
      content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Webhook not found') } },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// DELETE /webhooks/{id}
registry.registerPath({
  method: 'delete',
  path: '/api/v1/webhooks/{id}',
  operationId: 'deleteWebhook',
  tags: ['Webhooks'],
  summary: 'Delete a webhook',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'Webhook deleted',
      content: {
        'application/json': {
          schema: envelope(z.object({ deleted: z.boolean().openapi({ example: true }) })),
        },
      },
    },
    401: commonErrorResponses[401],
    404: {
      description: 'Resource not found',
      content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Webhook not found') } },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// GET /webhooks/{id}/deliveries
registry.registerPath({
  method: 'get',
  path: '/api/v1/webhooks/{id}/deliveries',
  operationId: 'getWebhookDeliveries',
  tags: ['Webhooks'],
  summary: 'List webhook delivery history',
  description: 'Returns a paginated log of webhook delivery attempts for a specific webhook.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      page: z.coerce.number().int().min(1).default(1).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(20).optional(),
    }),
  },
  responses: {
    200: {
      description: 'Delivery history',
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              deliveries: z.array(WebhookDeliverySchema),
              pagination: PaginationSchema,
            }),
          ),
        },
      },
    },
    401: commonErrorResponses[401],
    404: {
      description: 'Resource not found',
      content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Webhook not found') } },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// POST /webhooks/{id}/test
registry.registerPath({
  method: 'post',
  path: '/api/v1/webhooks/{id}/test',
  operationId: 'testWebhook',
  tags: ['Webhooks'],
  summary: 'Send a test webhook',
  description: 'Sends a test payload to the webhook URL and returns the delivery result.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'Test delivery result',
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              success: z.boolean(),
              statusCode: z.number().int(),
              durationMs: z.number().int(),
              responseBody: z.string(),
            }),
          ),
        },
      },
    },
    401: commonErrorResponses[401],
    404: {
      description: 'Resource not found',
      content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', 'Webhook not found') } },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// ── Findings, artifacts and site data (the agent fix loop) ─────────────────

const upgradeRequired = (message: string) => ({
  description: 'Not included with this plan',
  content: { 'application/json': { schema: errorEnvelope('UPGRADE_REQUIRED', message) } },
});
const missingScope = (scope: string) => ({
  description: `The API key lacks the \`${scope}\` scope`,
  content: {
    'application/json': {
      schema: errorEnvelope('FORBIDDEN', `API key does not have the required scope: ${scope}`),
    },
  },
});
const notFound = (message: string) => ({
  description: 'Resource not found',
  content: { 'application/json': { schema: errorEnvelope('NOT_FOUND', message) } },
});

const FindingVerificationSchema = z
  .object({
    findingId: z.string(),
    ruleId: z.string(),
    status: z.enum(['verified', 'still_failing', 'unverifiable']),
    checks: z.array(
      z.object({
        check: z.string(),
        passed: z.boolean(),
        detail: z
          .string()
          .openapi({ description: 'One actionable line. Never contains page markup.' }),
      }),
    ),
    verifiedAt: z.string().datetime(),
    reason: z.string().optional().openapi({
      description: 'Present when nothing could be proven, saying what would prove it.',
    }),
  })
  .openapi('FindingVerification');

registry.registerPath({
  method: 'post',
  path: '/api/v1/findings/verify',
  operationId: 'verifyFindings',
  tags: ['Findings'],
  summary: 'Check whether fixes landed',
  description: `Re-checks findings against the live site with one fetch each, instead of a paid re-scan. Name exactly one of \`reportId\`, \`domainId\` or \`siteAnalysisId\`. The findings and what to fetch are derived from GenReady's own stored analysis; a request cannot supply URLs.

Included with paid plans (\`monitoring.fixVerification\`), up to 500 checks per user per UTC day. Does not use API credits. Requires the \`report:read\` scope.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              reportId: z.string().uuid().optional(),
              domainId: z.string().uuid().optional(),
              siteAnalysisId: z.string().uuid().optional(),
              findingIds: z.array(z.string()).max(100).optional().openapi({
                description: 'Limit the check to these finding ids. Omit to check all.',
              }),
            })
            .openapi('VerifyFindingsRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Verification results',
      headers: rateLimitHeaders,
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              checkedAt: z.string().datetime(),
              summary: z.object({
                verified: z.number().int(),
                stillFailing: z.number().int(),
                unverifiable: z.number().int(),
              }),
              results: z.array(FindingVerificationSchema),
            }),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    402: upgradeRequired('Fix verification is included with paid plans.'),
    403: missingScope('report:read'),
    404: notFound('No such report or domain'),
    429: {
      description: 'Daily verification limit reached (500 per user per UTC day), or rate limited',
      content: {
        'application/json': {
          schema: errorEnvelope('VERIFY_LIMIT_REACHED', 'Daily verification limit reached'),
        },
      },
    },
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/findings/{id}',
  operationId: 'updateFinding',
  tags: ['Findings'],
  summary: 'Record what you did about a finding',
  description: `Marks a stored finding as \`open\`, \`fixed_pending\` (you shipped a fix and have not verified it yet) or \`ignored\` (a \`reason\` is required). \`verified\` cannot be set here: it is earned by calling \`POST /api/v1/findings/verify\` after deploying. Requires the \`report:read\` scope.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({
      id: z.string().openapi({ example: 'robots.gptbot_blocked~a1b2c3d4e5f6a7b8' }),
    }),
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              status: z.enum(['open', 'fixed_pending', 'ignored']),
              reason: z.string().max(500).optional(),
              ignoredUntil: z.string().datetime().optional(),
            })
            .openapi('UpdateFindingRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The finding as stored',
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              id: z.string(),
              ruleId: z.string(),
              status: z.enum(['open', 'fixed_pending', 'verified', 'regressed', 'ignored']),
              reason: z.string().nullable(),
              ignoredUntil: z.string().datetime().nullable(),
              updatedAt: z.string().datetime(),
            }),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: missingScope('report:read'),
    404: notFound('No such finding'),
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/artifacts/{kind}',
  operationId: 'getArtifact',
  tags: ['Artifacts'],
  summary: 'Get a file to commit',
  description: `Generates a \`robots.txt\`, \`llms.txt\` or JSON-LD block from what GenReady measured. Pass \`reportId\` (page) or \`domainId\` (site; not for \`jsonld\`, which is per page). Anything that was not measured comes back as a TODO for a person, never a guess (\`needsHumanInput\`), and a generated \`robots.txt\` never widens crawler access.

Included with paid plans (\`report.fixArtifacts\`). Does not use API credits. Requires the \`report:read\` scope.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ kind: z.enum(['robots_txt', 'llms_txt', 'jsonld']) }),
    query: z.object({
      reportId: z.string().uuid().optional(),
      domainId: z.string().uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: 'The generated file',
      content: {
        'application/json': {
          schema: envelope(
            z
              .object({
                kind: z.enum(['robots_txt', 'llms_txt', 'jsonld']),
                filename: z.string().openapi({ example: 'robots.txt' }),
                contentType: z.string().openapi({ example: 'text/plain' }),
                content: z.string(),
                changed: z.boolean().openapi({
                  description: 'False when the current file already does the right thing.',
                }),
                containsSiteText: z
                  .boolean()
                  .openapi({ description: 'True when the file embeds text taken from the site.' }),
                needsHumanInput: z
                  .boolean()
                  .openapi({ description: 'True when a TODO is left for a person to fill in.' }),
                notes: z.array(z.string()),
                summary: z.array(z.string()).openapi({
                  description:
                    'Short lines describing the change, safe to show without the file. Never contains text read from the site.',
                }),
              })
              .openapi('GeneratedArtifact'),
          ),
        },
      },
    },
    400: {
      description: 'Unknown kind, or not exactly one of reportId / domainId',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'INVALID_KIND',
            'Unknown artifact kind. Try one of: robots_txt, llms_txt, jsonld',
          ),
        },
      },
    },
    401: commonErrorResponses[401],
    402: upgradeRequired('Generated files are included with paid plans.'),
    403: missingScope('report:read'),
    404: notFound('Report not found'),
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/artifacts/robots_txt/merge',
  operationId: 'mergeRobotsTxt',
  tags: ['Artifacts'],
  summary: 'Merge GenReady changes into the robots.txt a site serves now',
  description: `Send the \`robots.txt\` the site serves now. GenReady builds the fixed file with the same generator as \`getArtifact\`, checks that access for non-AI crawlers is unchanged in two parsers (\`robotsEval\`, \`robots-parser\`), and returns the new file, a unified diff and the checks. If a check fails, or the file is too large or complex to check, nothing is returned and the answer is \`422 UNSAFE_MERGE\`.

Included with paid plans (\`report.fixArtifacts\`). Limited to 30 merge calls per user per hour, shared across robots.txt, llms.txt and JSON-LD. Does not use API credits. Requires the \`report:read\` scope.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              domainId: z.string().uuid(),
              base: z.object({
                mode: z.enum(['virtual', 'file']).openapi({
                  description:
                    '`virtual` when WordPress builds the file on the fly, `file` when it is a real file on disk.',
                }),
                content: z
                  .string()
                  .openapi({ description: 'The file as served now. Up to 512,000 bytes.' }),
              }),
              options: z
                .object({
                  contentSignal: z.boolean().optional().openapi({
                    description: 'Declare AI usage preferences (Content-Signal). Default true.',
                  }),
                })
                .optional(),
            })
            .openapi('RobotsMergeRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The merged file',
      content: {
        'application/json': {
          schema: envelope(
            z
              .object({
                content: z.string(),
                changed: z.boolean(),
                diff: z
                  .string()
                  .openapi({ description: 'Unified diff from the base to the new file.' }),
                summary: z.array(z.string()),
                notes: z.array(z.string()),
                needsHumanInput: z.boolean(),
                baseSha256: z.string(),
                checks: z.object({
                  nonAiAccessUnchanged: z.literal(true),
                  parsers: z
                    .array(z.string())
                    .openapi({ example: ['robotsEval', 'robots-parser'] }),
                }),
                live: z.object({
                  sha256: z.string().nullable().openapi({
                    description:
                      'Hash of the file the site serves, or null when it could not be read.',
                  }),
                  differsFromBase: z.boolean(),
                }),
              })
              .openapi('RobotsMergeResult'),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    402: {
      description: 'Not included with this plan',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'PLAN_REQUIRED',
            `Paid GenReady plans generate this file.${pricingHint('See')}`,
          ),
        },
      },
    },
    403: missingScope('report:read'),
    404: notFound('Domain not found'),
    422: {
      description:
        'The change was not made: it would change access for a non-AI crawler, or the file could not be checked safely',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'UNSAFE_MERGE',
            'GenReady stopped this change because it would change access for Googlebot.',
          ),
        },
      },
    },
    429: rateLimitedWithRetry(
      'The user made 30 merge calls (all three kinds together) in the last hour.',
    ),
    500: commonErrorResponses[500],
  },
});

const planRequired402 = {
  description: 'Not included with this plan',
  content: {
    'application/json': {
      schema: errorEnvelope(
        'PLAN_REQUIRED',
        `Paid GenReady plans generate this file.${pricingHint('See')}`,
      ),
    },
  },
};

registry.registerPath({
  method: 'post',
  path: '/api/v1/artifacts/llms_txt/merge',
  operationId: 'mergeLlmsTxt',
  tags: ['Artifacts'],
  summary: 'Build llms.txt from the pages and posts of a WordPress site',
  description: `Send the site name, tagline and page list that WordPress knows. GenReady builds \`llms.txt\` from them with the same generator as \`getArtifact\`. No site analysis is needed. Pages on another host and non-http(s) URLs are dropped. An empty tagline or an empty page list comes back as a TODO and is named in \`missing\`.

Included with paid plans (\`report.fixArtifacts\`). Limited to 30 merge calls per user per hour, shared across robots.txt, llms.txt and JSON-LD. Does not use API credits. Requires the \`report:read\` scope.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              domainId: z.string().uuid(),
              base: z.object({
                mode: z.enum(['virtual', 'file']),
                content: z.string().nullable().openapi({
                  description: 'The file as served now, or null. Up to 512,000 bytes.',
                }),
              }),
              site: z.object({
                name: z.string().min(1).max(200),
                tagline: z.string().max(500).openapi({ description: 'May be empty.' }),
                pages: z
                  .array(
                    z.object({
                      title: z.string().max(300),
                      url: z.string().url().max(2048),
                      type: z.enum(['page', 'post']),
                    }),
                  )
                  .max(200),
              }),
            })
            .openapi('LlmsMergeRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The new llms.txt',
      content: {
        'application/json': {
          schema: envelope(
            z
              .object({
                content: z.string(),
                changed: z.boolean(),
                diff: z.string(),
                summary: z.array(z.string()),
                notes: z.array(z.string()),
                needsHumanInput: z.boolean(),
                missing: z.array(z.enum(['summary', 'pages'])),
              })
              .openapi('LlmsMergeResult'),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    402: planRequired402,
    403: missingScope('report:read'),
    404: notFound('Domain not found'),
    429: rateLimitedWithRetry(
      'The user made 30 merge calls (all three kinds together) in the last hour.',
    ),
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/artifacts/jsonld/merge',
  operationId: 'mergeJsonLd',
  tags: ['Artifacts'],
  summary: 'Build the JSON-LD node for one scanned page, filled with WordPress facts',
  description: `Returns the JSON-LD node as a JSON object, never as HTML. Values the scan measured win. WordPress facts fill only fields the scan did not measure and the schema type uses. Anything still unknown is a TODO named in \`missing\`.

\`existing\` says what structured data the scan found on the page: the schema types present and the properties still missing for rich-result eligibility. It is \`null\` when the report has no structured-data measurement. A client should not add its own block when \`type\` is already in \`existing.types\`, and should not apply the node when \`existing\` is \`null\`.

Included with paid plans (\`report.fixArtifacts\`). Limited to 30 merge calls per user per hour, shared across robots.txt, llms.txt and JSON-LD. Does not use API credits. Requires the \`report:read\` scope.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              domainId: z.string().uuid(),
              reportId: z.string().uuid(),
              wp: z.object({
                title: z.string().max(300).optional(),
                author: z.string().max(300).optional(),
                datePublished: z.string().datetime({ offset: true }).optional(),
                dateModified: z.string().datetime({ offset: true }).optional(),
              }),
            })
            .openapi('JsonLdMergeRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The JSON-LD node',
      content: {
        'application/json': {
          schema: envelope(
            z
              .object({
                type: z.string().openapi({ example: 'BlogPosting' }),
                node: z.record(z.string(), z.unknown()),
                missing: z.array(z.string()),
                changed: z.boolean(),
                summary: z.array(z.string()),
                notes: z.array(z.string()),
                existing: z
                  .object({
                    types: z.array(z.string()).openapi({ example: ['Article', 'BreadcrumbList'] }),
                    missingProps: z.array(z.string()).openapi({ example: ['image'] }),
                  })
                  .nullable()
                  .openapi({
                    description:
                      'What the scan found on the page, or null when the report has no structured-data measurement.',
                  }),
              })
              .openapi('JsonLdMergeResult'),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    402: planRequired402,
    403: missingScope('report:read'),
    404: notFound('Report not found'),
    429: rateLimitedWithRetry(
      'The user made 30 merge calls (all three kinds together) in the last hour.',
    ),
    500: commonErrorResponses[500],
  },
});

const DomainSchema = z
  .object({
    id: z.string().uuid(),
    hostname: z.string().openapi({ example: 'example.com' }),
    displayName: z.string().nullable(),
    verificationStatus: z.string().openapi({ example: 'verified' }),
    createdAt: z.string().datetime(),
    fixPlanUrl: z.string().openapi({ example: '/api/v1/domains/{id}/fix-plan' }),
    client: z
      .object({ id: z.string().uuid(), name: z.string().openapi({ example: 'Acme Dental' }) })
      .nullable()
      .openapi({
        description:
          'The agency client the site belongs to, or null. Only an Agency account has clients.',
      }),
  })
  .openapi('Domain');

registry.registerPath({
  method: 'get',
  path: '/api/v1/domains',
  operationId: 'listDomains',
  tags: ['Domains'],
  summary: 'List your sites',
  description:
    'The domains on your account. Requires the `domain:read` scope ("Read site data"), which keys do not carry unless you enable it when creating them.',
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: {
      description: 'Your domains',
      content: {
        'application/json': { schema: envelope(z.object({ domains: z.array(DomainSchema) })) },
      },
    },
    401: commonErrorResponses[401],
    403: missingScope('domain:read'),
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

const ClientSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().openapi({ example: 'Acme Dental' }),
    domainIds: z.array(z.string().uuid()).openapi({
      description:
        'The sites of the client that are not archived. A paused site is in this list, and the report leaves it out.',
    }),
    createdAt: z.string().datetime(),
  })
  .openapi('Client');

const agencyOnly = {
  description:
    'The key lacks the `domain:read` scope (`FORBIDDEN`), or the plan of the owner is not Agency (`PLAN_REQUIRED`)',
  content: {
    'application/json': {
      schema: errorEnvelope('PLAN_REQUIRED', agencyPlanText()),
    },
  },
};

registry.registerPath({
  method: 'get',
  path: '/api/v1/clients',
  operationId: 'listClients',
  tags: ['Clients'],
  summary: 'List the clients of an agency',
  description:
    'The clients of the account and the ids of their sites. Agency plans only. For a key of the owner or of a team member. A key limited to one site gets 404. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  responses: {
    200: {
      description: 'The clients',
      content: {
        'application/json': { schema: envelope(z.object({ clients: z.array(ClientSchema) })) },
      },
    },
    401: commonErrorResponses[401],
    403: agencyOnly,
    404: notFound('Not found'),
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/clients/{id}/report',
  operationId: 'getClientReport',
  tags: ['Clients'],
  summary: 'Download the PDF report of a client',
  description:
    'The report of one client: all its live sites (a paused or archived site is left out). AI visibility is for the last 4 weeks and the 4 weeks before; fixes are for the last 28 days. The PDF carries the branding of the agency. It can take up to 60 seconds: a render that takes longer answers 408. Agency plans only. A client of another account and a missing client both answer 404. A key limited to one site gets 404. The PDF export limit is 10 an hour for each user, shared with the other PDF exports. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'The PDF report',
      headers: {
        'X-PDF-Cache': {
          description: '`hit` when the PDF came from the cache, `miss` when it was rendered now',
          schema: { type: 'string' as const, enum: ['hit', 'miss'] },
        },
      },
      content: { 'application/pdf': { schema: { type: 'string' as const, format: 'binary' } } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: agencyOnly,
    404: notFound('No such client.'),
    408: {
      description:
        'The report took longer than 60 seconds. The body is `{ "message": "Request timeout", "code": "REQUEST_TIMEOUT", "timeout": 60000 }`, not the usual envelope. The render may finish after this answer, so a second call often returns the cached PDF.',
      content: {
        'application/json': {
          schema: z.object({
            message: z.string(),
            code: z.literal('REQUEST_TIMEOUT'),
            timeout: z.number(),
          }),
        },
      },
    },
    429: {
      description:
        'The PDF export limit of 10 an hour is used. The body is `{ "message": "..." }`.',
      content: {
        'application/json': { schema: z.object({ message: z.string() }) },
      },
    },
    500: {
      description:
        'The PDF could not be made (`PDF_FAILED`), or another server error (`INTERNAL_ERROR`). Try again.',
      content: {
        'application/json': {
          schema: errorEnvelope('PDF_FAILED', 'Failed to generate PDF. Please try again.'),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/domains',
  operationId: 'addDomain',
  tags: ['Domains'],
  summary: 'Add a site',
  description:
    'Adds a site to your account, or returns it if it is already there (200). The response carries `verificationToken`: put it in a `genready-site-verification` meta tag on the home page, then call `POST /api/v1/domains/{id}/verify`. Your plan limits how many sites you can add (402). Requires the `domain:write` scope, which keys do not carry unless you enable it. A key limited to one site can only add that site.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              hostname: z.string().min(1).max(253).openapi({ example: 'example.com' }),
              displayName: z.string().max(120).optional(),
            })
            .openapi('AddDomainRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The site was already on your account',
      content: {
        'application/json': {
          schema: envelope(
            z.object({ domain: DomainSchema.extend({ verificationToken: z.string() }) }),
          ),
        },
      },
    },
    201: {
      description: 'The site was added',
      content: {
        'application/json': {
          schema: envelope(
            z.object({ domain: DomainSchema.extend({ verificationToken: z.string() }) }),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    402: {
      description: 'Your plan has no free site slot',
      content: {
        'application/json': {
          schema: errorEnvelope('DOMAIN_LIMIT_REACHED', 'Your free plan has no free site slot.'),
        },
      },
    },
    403: missingScope('domain:write'),
    404: notFound('Not found'),
    409: {
      description: 'The site is connected to another account',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'VERIFIED_ELSEWHERE',
            'This site is connected to another GenReady account.',
          ),
        },
      },
    },
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/domains/{id}/verify',
  operationId: 'verifyDomain',
  tags: ['Domains'],
  summary: 'Check the verification meta tag',
  description:
    'Fetches the home page and looks for the verification meta tag. `verified: false` is a normal answer; `detail` says what to fix. If the site is already verified, the answer is `verified: true` with `detail` "<hostname> is already verified." and no fetch is made. Limited to 10 checks per hour for each site. Requires the `domain:write` scope.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z.object({ method: z.literal('meta') }).openapi('VerifyDomainRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The result of the check',
      content: {
        'application/json': {
          schema: envelope(z.object({ verified: z.boolean(), detail: z.string() })),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: missingScope('domain:write'),
    404: notFound('Domain not found'),
    429: rateLimitedWithRetry('This site had 10 verification checks in the last hour.'),
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/domains/{id}/live-check',
  operationId: 'liveCheckDomain',
  tags: ['Domains'],
  summary: 'Check that the site serves the file you applied',
  description:
    'Fetches `path` on the verified site and compares the response with `sha256`. The comparison is exact: it hashes the bytes the site sent, with no trimming or line-ending changes, so send the hash of the exact content you applied. Up to 3 redirects are followed, only over HTTPS to the same site or its `www`/apex twin (any other redirect counts as not live); `status` and `cache` describe the final response. `cache` carries the `Age` and `cf-cache-status` headers, so a stale CDN copy can be told from a file that was never applied. A site that cannot be reached answers 200 with `status: null` and `match: false`. The site must be verified (409 otherwise). Limited to 30 checks per hour for each site. Requires the `domain:read` scope.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              path: z.string().max(2048).openapi({ example: '/llms.txt' }),
              sha256: z.string().regex(/^[a-f0-9]{64}$/),
            })
            .openapi('LiveCheckRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'What the live site serves',
      content: {
        'application/json': {
          schema: envelope(
            z
              .object({
                status: z.number().int().nullable(),
                match: z.boolean(),
                cache: z.object({
                  age: z.number().int().nullable(),
                  cfCacheStatus: z.string().nullable(),
                }),
              })
              .openapi('LiveCheckResult'),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: missingScope('domain:read'),
    404: notFound('Domain not found'),
    409: {
      description: 'The site is not verified',
      content: {
        'application/json': {
          schema: errorEnvelope('NOT_VERIFIED', 'Verify this site first.'),
        },
      },
    },
    429: rateLimitedWithRetry('This site had 30 live checks in the last hour.'),
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/domains/{id}/site-analyses',
  operationId: 'startSiteAnalysis',
  tags: ['Domains'],
  summary: 'Scan a whole site',
  description: `Starts a site analysis of a verified domain. It discovers pages, curates them automatically (homepage first, then the highest-impact pages, utility pages last) and scans them without another call.

**A site analysis uses no API credits.** Each site gets one analysis a week, from the dashboard or from the API (429 for a second run). The plan caps the pages of a run. Cap it lower with \`curation.maxPages\`. Requires the \`site:analyze\` scope, which is off by default. Subscribe to \`finding.regressed\` or poll \`GET /api/v1/site-analyses/{id}/fix-plan\` for results.`,
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z
            .object({
              seedUrls: z.array(z.string().url()).max(200).optional(),
              curation: z
                .object({
                  mode: z.literal('auto'),
                  include: z.array(z.string()).max(50).optional(),
                  exclude: z.array(z.string()).max(50).optional(),
                  maxPages: z.number().int().min(1).max(MAX_SITE_ANALYSIS_PAGES).optional(),
                })
                .optional(),
            })
            .openapi('StartSiteAnalysisRequest'),
        },
      },
    },
  },
  responses: {
    202: {
      description: 'Discovery started',
      content: {
        'application/json': {
          schema: envelope(
            z.object({
              siteAnalysisId: z.string().uuid(),
              domainId: z.string().uuid(),
              status: z.literal('discovering'),
              pageCapForPlan: z.number().int(),
              note: z.string(),
            }),
          ),
        },
      },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: missingScope('site:analyze'),
    404: notFound('Domain not found'),
    429: {
      description:
        'Plan does not include site analysis, the site had its scan of the week, or rate limited',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'SITE_ANALYSIS_LIMIT',
            'This site already had its scan of the week. The next one can start at 2027-01-05T10:00:00.000Z.',
          ),
        },
      },
    },
    500: commonErrorResponses[500],
  },
});

const FixPlanSchema = z
  .object({
    domainId: z.string().uuid(),
    siteAnalysisId: z.string().uuid(),
    generatedAt: z.string().datetime(),
    failedPages: z.number().int().openapi({
      description:
        'Pages of the run that could not be scanned. They do not count in the plan or in the score of the site.',
      example: 0,
    }),
    actions: z.array(
      z
        .object({
          id: z.string(),
          source: z.enum(['issue', 'site_check']),
          title: z.string(),
          metric: z.string().openapi({ example: 'AI Access Rules' }),
          severity: z.enum(['critical', 'high', 'medium', 'low']),
          impactTier: z.enum(['high', 'medium', 'low']),
          category: z.string().openapi({ example: 'crawlability' }),
          affectedPageCount: z.number().int(),
          confidence: z.enum(['exact', 'high', 'medium', 'low']),
          problem: z.string(),
          fix: z.string(),
          verifyUrls: z.array(z.string()),
        })
        .openapi('FixPlanAction'),
    ),
    findings: z.array(FindingSchema),
  })
  .openapi('FixPlan', {
    description:
      'Ranked site-wide fixes from a site analysis, highest impact first, plus the same fixes as Finding objects an agent can verify.',
  });

const DomainFixPlanSchema = FixPlanSchema.extend({
  analyzedAt: z.string().datetime().nullable().openapi({
    description:
      'When the last full analysis of the site ended. A re-scan of chosen pages does not change it. `generatedAt` is when this plan was built from the stored pages.',
  }),
  accessUnverified: z.boolean().optional().openapi({
    description:
      '`true` when the analysis did not check what robots.txt allows, so a missing finding about it is not a result. Left out when it was checked.',
  }),
  completedPages: z.number().int().openapi({
    description: 'Pages of the run that have a result.',
    example: 40,
  }),
  blockedRun: z
    .object({ siteAnalysisId: z.string().uuid(), error: z.string() })
    .nullable()
    .openapi({
      description:
        "Set when the newest site analysis has no result: the site's robots.txt stopped it, or no page could be scanned. `error` gives the reason, and the plan is from an older analysis. Otherwise null.",
    }),
}).openapi('DomainFixPlan');

const RunFixPlanSchema = FixPlanSchema.extend({
  status: z
    .enum([
      'discovering',
      'awaiting_curation',
      'queued',
      'analyzing',
      'paused',
      'complete',
      'failed',
    ])
    .openapi({ description: 'The status of the run. The plan is final when it is `complete`.' }),
  error: z.string().nullable().openapi({
    description:
      "Why the run has no result: the site's robots.txt stopped it, or no page could be scanned. Otherwise null.",
  }),
}).openapi('SiteAnalysisFixPlan');

registry.registerPath({
  method: 'get',
  path: '/api/v1/domains/{id}/fix-plan',
  operationId: 'getDomainFixPlan',
  tags: ['Domains'],
  summary: 'Read the fix plan of a site',
  description:
    'The fix plan from the latest completed site analysis of this domain. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'The fix plan',
      content: { 'application/json': { schema: envelope(DomainFixPlanSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: missingScope('domain:read'),
    404: notFound('No completed site analysis for this domain'),
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/site-analyses/{id}/fix-plan',
  operationId: 'getSiteAnalysisFixPlan',
  tags: ['Domains'],
  summary: 'Read the fix plan of one site scan',
  description:
    'The fix plan from a specific site analysis run, for example one started with `POST /api/v1/domains/{id}/site-analyses`. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'The fix plan',
      content: { 'application/json': { schema: envelope(RunFixPlanSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: missingScope('domain:read'),
    404: notFound('Site analysis not found'),
    429: commonErrorResponses[429],
    500: commonErrorResponses[500],
  },
});

// ── AI visibility results, list and plans ──────────────────────────────────────────

const VisibilityPlaceSchema = z
  .object({
    placeKey: z.string().openapi({
      description:
        'The key of the place. Send it as `placeKey` to make a plan. For a Reddit thread it is the thread URL. For a topic it is `topic:<week>:<n>`.',
    }),
    kind: z.enum(['article', 'platform', 'own_site', 'listen_thread', 'listen_topic']),
    rank: z.number().int(),
    title: z.string().nullable(),
    host: z.string(),
    url: z.string().nullable(),
    answers: z.number().int(),
    prompts: z.array(z.string()),
    note: z.string().nullable(),
    brief: z.object({ id: z.string().uuid(), status: z.string() }).nullable(),
  })
  .passthrough();

const VisibilityListSchema = z
  .object({
    weekStart: z.string().nullable(),
    builtAt: z.string().nullable(),
    places: z.array(VisibilityPlaceSchema),
    briefsLeft: z.number().int().openapi({ description: 'Plans left for this site this month.' }),
    monthLabel: z.string(),
    briefs: z.array(z.object({ id: z.string().uuid() }).passthrough()),
  })
  .openapi('VisibilityList');

const VisibilityPlanSchema = z
  .object({
    id: z.string().uuid(),
    placeKey: z.string(),
    kind: z.enum(['article', 'platform', 'own_site', 'listen_thread', 'listen_topic']),
    title: z.string().nullable(),
    status: z.enum(['open', 'done', 'dismissed', 'closed']),
    resultUrl: z.string().nullable(),
    content: z.object({ kind: z.string() }).passthrough(),
    createdAt: z.string(),
    doneAt: z.string().nullable(),
  })
  .passthrough()
  .openapi('VisibilityPlan', {
    description:
      'A plan for one place of the list. For a reply the `content.points` are ideas. A person or the agent writes the reply in its own words.',
  });

const visibilityGateErrors = {
  400: commonErrorResponses[400],
  401: commonErrorResponses[401],
  404: notFound('No such domain.'),
  429: commonErrorResponses[429],
  500: commonErrorResponses[500],
};
const planRequired = {
  description: 'The plan of the owner does not include AI visibility tracking',
  content: {
    'application/json': {
      schema: errorEnvelope(
        'PLAN_REQUIRED',
        `AI visibility tracking is part of the paid plans.${pricingHint('See')}`,
      ),
    },
  },
};

registry.registerPath({
  method: 'get',
  path: '/api/v1/domains/{id}/visibility',
  operationId: 'getVisibilityResults',
  tags: ['Domains'],
  summary: 'Read how often AI answers name a site',
  description:
    'How often AI answers name the brand and link to the site, for each week and each engine: ChatGPT, Google AI Overview, Google AI Mode and Gemini. It also has the newest result of each prompt and the hosts that the answers cite. Read `state` and `waitingFor` first: a new site has no numbers yet. The answers of the engines are samples, so a small change between two weeks can be chance. A 403 `FORBIDDEN` means that the credential lacks the `domain:read` scope; a 403 `PLAN_REQUIRED` means that the plan of the owner does not include tracking. Paid plans only. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({
      range: z
        .enum(OVERVIEW_RANGES)
        .default('12w')
        .openapi({ description: 'The weeks in `series`: 12 weeks, 6 months or all.' }),
    }),
  },
  responses: {
    200: {
      description: 'The results of the tracking, or the reason why there are no numbers',
      content: { 'application/json': { schema: envelope(VisibilityResultsSchema) } },
    },
    ...visibilityGateErrors,
    403: missingScope('domain:read'),
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/domains/{id}/visibility/list',
  operationId: 'getVisibilityList',
  tags: ['Domains'],
  summary: 'Read the AI visibility list of a site',
  description:
    'The places of the week where the site is missing from AI answers: articles, platforms, own pages, and (from Listen) Reddit and X threads to reply in and topics to write about. Each place has a `placeKey` for `POST /api/v1/domains/{id}/visibility/plans`. Paid plans only. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'The list of the week',
      content: { 'application/json': { schema: envelope(VisibilityListSchema) } },
    },
    ...visibilityGateErrors,
    403: missingScope('domain:read'),
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/v1/domains/{id}/visibility/plans',
  operationId: 'createVisibilityPlan',
  tags: ['Domains'],
  summary: 'Make a plan for one place of the list',
  description:
    'Writes a plan for one place. It can take up to 2 minutes. Each plan uses 1 of the 4 plans of the site this month (a failed write does not count). A reply plan holds ideas for a reply: the reply is written by a person or the agent in its own words, never with a link to the site, and it names the brand only when it answers the question. Limited to 10 plans an hour for each user. A 403 `FORBIDDEN` means the credential lacks the `content:write` scope; a 403 `PLAN_REQUIRED` means the plan of the owner does not include tracking. Requires the `content:write` scope, which keys do not carry unless you enable it.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z
            .object({ placeKey: z.string().min(1).max(2100) })
            .openapi('CreateVisibilityPlanRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The plan',
      content: { 'application/json': { schema: envelope(VisibilityPlanSchema) } },
    },
    ...visibilityGateErrors,
    403: missingScope('content:write'),
    409: {
      description:
        'The month has no plan left (`BRIEF_LIMIT`), the place has a plan (`BRIEF_EXISTS`), a plan is being written (`BRIEF_IN_PROGRESS`), or the site is paused',
      content: {
        'application/json': {
          schema: errorEnvelope('BRIEF_EXISTS', 'This place has a plan already.'),
        },
      },
    },
    502: {
      description: 'The plan could not be written. It does not count',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'BRIEF_FAILED',
            'Could not write the plan. Try again in a few minutes. It does not count.',
          ),
        },
      },
    },
    503: {
      description: 'Plans are not available on this server',
      content: {
        'application/json': {
          schema: errorEnvelope('LLM_UNAVAILABLE', 'Plans are not available on this server.'),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/domains/{id}/visibility/plans/{planId}',
  operationId: 'getVisibilityPlan',
  tags: ['Domains'],
  summary: 'Read one plan',
  description: 'One plan of the site. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid(), planId: z.string().uuid() }) },
  responses: {
    200: {
      description: 'The plan',
      content: { 'application/json': { schema: envelope(VisibilityPlanSchema) } },
    },
    ...visibilityGateErrors,
    403: missingScope('domain:read'),
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/v1/domains/{id}/visibility/plans/{planId}',
  operationId: 'updateVisibilityPlan',
  tags: ['Domains'],
  summary: 'Mark a plan done or dismissed',
  description:
    'Send `{ "action": "done", "resultUrl": "..." }` after the work is live, or `{ "action": "dismiss" }`. A dismissed plan still counts for the month. For a reply, `resultUrl` is the link of the reply in the thread of the plan (a share link is refused with 400 `INVALID_URL`). Requires the `content:write` scope.',
  security: [{ [bearerAuth.name]: [] }],
  request: {
    params: z.object({ id: z.string().uuid(), planId: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z
            .discriminatedUnion('action', [
              z.object({ action: z.literal('done'), resultUrl: z.string().max(2100).optional() }),
              z.object({ action: z.literal('dismiss') }),
            ])
            .openapi('UpdateVisibilityPlanRequest'),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'The plan after the change',
      content: { 'application/json': { schema: envelope(VisibilityPlanSchema) } },
    },
    ...visibilityGateErrors,
    403: missingScope('content:write'),
    409: {
      description: 'The plan is not open any more',
      content: {
        'application/json': {
          schema: errorEnvelope('BRIEF_NOT_OPEN', 'This plan is not open any more.'),
        },
      },
    },
  },
});

// ── AI bot visits ─────────────────────────────────────────────────────────

registry.registerPath({
  method: 'get',
  path: '/api/v1/domains/{id}/ai-bots',
  operationId: 'getAiBotVisits',
  tags: ['Domains'],
  summary: 'Read which AI bots visited a site',
  description:
    'Which AI bots read the pages of a site in the last 28 days, which ones the site refuses, and which pages to fix first. The numbers come from the Cloudflare account that the owner connected. A visit counts only if the IP address is on the list that the operator of the bot publishes, or if Cloudflare marks the bot as verified. The answer holds no IP address. Read `state` first: only `ok` has numbers. The plan of the account must include AI bot visits, otherwise the answer is 403 `PLAN_REQUIRED`. A 403 `FORBIDDEN` means that the credential lacks the `domain:read` scope. A site that does not exist, a site of another account and a site outside the limit of the key all answer the same 404. Requires the `domain:read` scope. Does not use API credits.',
  security: [{ [bearerAuth.name]: [] }],
  request: { params: z.object({ id: z.string().uuid() }) },
  responses: {
    200: {
      description: 'The visits of the site, or the reason why there are no numbers',
      content: { 'application/json': { schema: envelope(AiBotViewSchema) } },
    },
    400: commonErrorResponses[400],
    401: commonErrorResponses[401],
    403: {
      description:
        'The plan of the account does not include AI bot visits (`PLAN_REQUIRED`), or the API key lacks the `domain:read` scope (`FORBIDDEN`)',
      content: {
        'application/json': {
          schema: errorEnvelope('PLAN_REQUIRED', 'AI bot visits are not part of your plan.'),
        },
      },
    },
    404: {
      description:
        'No such site (`NOT_FOUND`), or the server has the Cloudflare connection turned off (`CLOUDFLARE_DISABLED`)',
      content: {
        'application/json': { schema: errorEnvelope('NOT_FOUND', 'No such domain.') },
      },
    },
    429: commonErrorResponses[429],
    503: {
      description: 'The visits could not be read. Try again later',
      content: {
        'application/json': {
          schema: errorEnvelope(
            'SERVICE_UNAVAILABLE',
            'AI bot visits are not available. Try again later.',
          ),
        },
      },
    },
  },
});

// ── Generator Function ────────────────────────────────────────────────────

export function generateOpenAPIDocument() {
  const generator = new OpenApiGeneratorV31(registry.definitions);

  const doc = generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'GenReady API',
      version: '1.0.0',
      description: `Analyze websites for AI readiness — content quality, crawlability, and overall AI search optimization.

GenReady helps you understand how well your content performs in AI-powered search engines like
ChatGPT, Perplexity, and Google AI Overviews.

**Plan allowances:** ${ALLOWANCES} calls a month. Free gets the scores and the fix
checklist, with a \`locked\` manifest listing withheld sections. Paid plans get full responses. A site analysis
uses no credits.
Every call counts once against the monthly allowance regardless of \`scope\`. See \`GET /api/v1/usage\`
for current consumption and \`PRICING.md\` in the repo for the full plan comparison.`,
      contact: {
        name: 'GenReady Support',
        url: CLOUD_ADDRESS,
        email: 'support@genready.ai',
      },
      // The terms are for the service in the cloud.
      license: isSelfHosted()
        ? { name: 'AGPL-3.0', url: 'https://github.com/genready/genready/blob/main/LICENSE' }
        : { name: 'Proprietary', url: `${ownAddress()}/terms` },
    },
    // Paths carry the /api/v1 prefix themselves, so the server URL must not.
    servers: [{ url: ownAddress(), description: 'Production' }],
    tags: [
      { name: 'Analysis', description: 'Submit URLs for AI readiness analysis' },
      { name: 'Reports', description: 'Retrieve and list analysis reports' },
      { name: 'Usage', description: 'Billing period usage statistics' },
      { name: 'Webhooks', description: 'Manage webhook endpoints for async notifications' },
      { name: 'Findings', description: 'Verify fixes and record what was done about a finding' },
      { name: 'Artifacts', description: 'Generated robots.txt, llms.txt and JSON-LD to commit' },
      { name: 'Domains', description: 'Monitored domains, whole-site analyses and fix plans' },
      { name: 'Clients', description: 'Agency clients and their PDF reports' },
      { name: 'Health', description: 'Health check (no auth required)' },
    ],
    security: [{ BearerApiKey: [] }],
  });
  return isSelfHosted() ? selfHostSpec(doc) : doc;
}

// ── CLI: write to openapi.yaml ────────────────────────────────────────────

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('generator.ts') || process.argv[1].endsWith('generator.js'));

if (isMainModule) {
  (async () => {
    const { default: YAML } = await import('yaml');
    const { writeFileSync } = await import('fs');
    const { resolve } = await import('path');

    const doc = generateOpenAPIDocument();
    const yamlStr = YAML.stringify(doc, { lineWidth: 120 });
    const outPath = resolve(process.cwd(), 'openapi.yaml');
    writeFileSync(outPath, yamlStr, 'utf-8');
    console.log(`✅ OpenAPI spec written to ${outPath}`);
  })();
}
