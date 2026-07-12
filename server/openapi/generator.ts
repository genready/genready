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
      meta: { requestId: 'req_example', timestamp: new Date().toISOString() },
      error: { code, message },
    },
  });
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
    description:
      "Monthly API call allowance for this key's plan (Free 25, Pro 500, Agency 3,000). Absent entirely on unlimited plans (e.g. Internal) — do not treat a missing header as zero.",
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
            'If true, blocks until analysis completes (up to 120s). Otherwise returns 202 immediately.',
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
    score: z.number(),
    verdict: z.enum(['pass', 'warn', 'fail', 'optimal']),
    value: z.unknown().openapi({ description: 'Raw metric value (type varies by metric)' }),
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
      })
      .optional(),
    recommendations: z.array(RecommendationSchema).optional(),
    fixChecklist: z.array(z.record(z.unknown())).nullable().optional().openapi({
      description:
        "Prioritized fix items (severity, category, metric, problem, fix) derived from the report. `null` when the `fixChecklist` section is locked for the caller's plan — see `locked`.",
    }),
    locked: z
      .array(z.string())
      .optional()
      .openapi({
        description:
          'Report section IDs withheld from this response because the API key\'s plan (or unlock grant) doesn\'t include them. Free-tier keys get scores and check statuses only, with this manifest listing what a paid key would additionally return (typically `["recommendations", "fixChecklist", "contentDetail"]`). Pro and Agency keys receive full responses (`locked: []`). The section → feature mapping lives in `shared/reportSections.ts`.',
        example: ['recommendations', 'fixChecklist', 'contentDetail'],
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
        overall: z.number().optional(),
        content: z.number().optional(),
        crawlability: z.number().optional(),
      })
      .optional(),
    createdAt: z.string().datetime(),
  })
  .openapi('ReportSummary');

const PaginationSchema = z
  .object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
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
        limit: z.number().int(),
        remaining: z.number().int(),
      })
      .openapi({
        description:
          'Web-UI scans are unlimited under the pivot model (guardrails only, not a plan limit). The live API currently returns { used: 0, limit: null, remaining: null } for this field — the non-nullable int type here reflects the pre-pivot response shape and should be treated as nullable in practice.',
      }),
    apiCredits: z
      .object({
        used: z.number().int(),
        limit: z.number().int(),
        remaining: z.number().int(),
      })
      .openapi({
        description:
          "Monthly count of POST /api/v1/analyze calls vs. the plan's allowance (Free 25, Pro 500, Agency 3,000; Internal unlimited). Every call counts once regardless of scope — there is no per-scope weighting or overage billing yet.",
      }),
  })
  .openapi('UsageData');

// Webhooks fire for exactly two events: a report finishing successfully, or failing.
const webhookEventEnum = z.enum(['report.completed', 'report.failed']).openapi('WebhookEvent');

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
    reportUrl: z.string().openapi({ example: 'https://genready.ai/api/v1/reports/{id}' }),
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

// Explicitly registered so both payload shapes appear under components/schemas
// even though no request/response body references them directly (they're
// documented for reference from the webhook-create endpoint description).
registry.register('WebhookReportCompletedPayload', WebhookReportCompletedPayloadSchema);
registry.register('WebhookReportFailedPayload', WebhookReportFailedPayloadSchema);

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
    id: z.string().uuid(),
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

// -- Path parameters --
const reportIdParam = registry.registerParameter(
  'ReportId',
  z
    .string()
    .uuid()
    .openapi({ param: { name: 'id', in: 'path' }, description: 'Report UUID' }),
);
const webhookIdParam = registry.registerParameter(
  'WebhookId',
  z
    .string()
    .uuid()
    .openapi({ param: { name: 'id', in: 'path' }, description: 'Webhook UUID' }),
);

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
you can poll. Set \`options.waitForCompletion: true\` to block until the analysis finishes (up to 120s).

**Scopes:**
- \`full\` — Content + Crawlability + AI analysis (~25-40s)
- \`content\` — Content quality only (~15-25s)
- \`crawlability\` — Technical crawlability only (~10-15s)

Every call counts once against your monthly allowance regardless of scope (Free 25/mo, Pro 500/mo, Agency 3,000/mo — see \`GET /api/v1/usage\`). Free-tier keys get score-only responses with a \`locked\` manifest; Pro and Agency keys get full responses including recommendations and the fix checklist.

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
          schema: errorEnvelope('CREDITS_EXHAUSTED', 'API credit limit reached'),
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
  description:
    "Returns usage statistics for the current billing period: web-UI report counts (unlimited under the pivot model) and monthly API call consumption against the plan's allowance (Free 25, Pro 500, Agency 3,000).",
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
  description: `Registers a webhook URL to receive event notifications. Exactly two events are supported:
\`report.completed\` (analysis finished successfully) and \`report.failed\` (analysis failed) —
see \`WebhookReportCompletedPayload\` and \`WebhookReportFailedPayload\` in the schema components for the
exact payload shape of each.
The webhook secret is returned **once** at creation — store it securely.
Payloads are signed with HMAC-SHA256 via the \`X-GenReady-Signature\` header.`,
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

// ── Generator Function ────────────────────────────────────────────────────

export function generateOpenAPIDocument() {
  const generator = new OpenApiGeneratorV31(registry.definitions);

  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'GenReady API',
      version: '1.0.0',
      description: `Analyze websites for AI readiness — content quality, crawlability, and overall AI search optimization.

GenReady helps you understand how well your content performs in AI-powered search engines like
ChatGPT, Perplexity, and Google AI Overviews.

**Plan allowances:** Free 25 calls/mo (score-only responses, with a \`locked\` manifest listing
withheld sections), Pro 500 calls/mo (full responses), Agency 3,000 calls/mo (full responses).
Every call counts once against the monthly allowance regardless of \`scope\`. See \`GET /api/v1/usage\`
for current consumption and \`PRICING.md\` in the repo for the full plan comparison.`,
      contact: {
        name: 'GenReady Support',
        url: 'https://genready.ai',
        email: 'support@genready.ai',
      },
      license: { name: 'Proprietary' },
    },
    servers: [{ url: 'https://genready.ai/api/v1', description: 'Production' }],
    tags: [
      { name: 'Analysis', description: 'Submit URLs for AI readiness analysis' },
      { name: 'Reports', description: 'Retrieve and list analysis reports' },
      { name: 'Usage', description: 'Billing period usage statistics' },
      { name: 'Webhooks', description: 'Manage webhook endpoints for async notifications' },
      { name: 'Health', description: 'Health check (no auth required)' },
    ],
    security: [{ BearerApiKey: [] }],
  });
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
