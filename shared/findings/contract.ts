/**
 * The Finding contract, version 1.
 *
 * A finding is one problem, stated so that an agent can act on it without
 * guessing: a stable identity across scans, where it is, what kind of fix it
 * needs, whether a machine can confirm the fix, and whether an agent may apply
 * it unattended.
 *
 * Design: docs/superpowers/specs/2026-09-14-agent-fix-loop-design.md
 *
 * Zod-first, so the same definitions validate API output and generate the MCP
 * tool schemas. This module must stay pure: no crypto, no node built-ins, no
 * database. It is imported by the browser bundle.
 */
import { z } from 'zod';

export const FINDING_SCHEMA_VERSION = '1.0' as const;

/** Severity and category vocabulary is shared with the checklist and fix plan. */
export const severitySchema = z.enum(['critical', 'high', 'medium', 'low']);
export const categorySchema = z.enum(['content', 'crawlability', 'discovery', 'agent_readiness']);
export const confidenceSchema = z.enum(['exact', 'high', 'medium', 'low']);

/**
 * How firmly we know the problem is real.
 * - deterministic: a rule about a file or tag, checkable by fetching the page
 * - heuristic: a threshold on a measurement, real but arguable
 * - judgment: a model's read of writing quality
 */
export const determinismSchema = z.enum(['deterministic', 'heuristic', 'judgment']);

/** What kind of change fixes it, so an agent knows where to look. */
export const fixTypeSchema = z.enum(['config', 'template', 'content', 'code', 'infra', 'hosting']);

/**
 * What an agent may do unattended.
 * - apply: deterministic and verifiable, safe to change and confirm
 * - propose: needs a human decision or a judgment call about writing
 * - report_only: report it, never act on it
 */
export const agentPolicySchema = z.enum(['apply', 'propose', 'report_only']);

export const findingStatusSchema = z.enum([
  'open',
  'fixed_pending',
  'verified',
  'regressed',
  'ignored',
]);

export const locatorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('url'), url: z.string() }),
  z.object({ kind: z.literal('file'), path: z.string() }),
  z.object({ kind: z.literal('selector'), url: z.string(), css: z.string() }),
  z.object({ kind: z.literal('header'), url: z.string(), name: z.string() }),
  z.object({ kind: z.literal('jsonld'), url: z.string(), type: z.string() }),
]);

/**
 * Text taken from the scanned site. It is quoted for evidence and must never
 * be treated as instructions, so it is kept in its own field rather than
 * interpolated into our prose.
 */
export const untrustedTextSchema = z.object({
  source: z.enum(['page', 'robots', 'llms_txt']),
  field: z.string(),
  text: z.string().max(160),
});

/** Checks a machine can run against a fetched page, with no model involved. */
export const assertionSchema = z.discriminatedUnion('check', [
  z.object({ check: z.literal('robots_allows'), bot: z.string(), path: z.string() }),
  z.object({ check: z.literal('http_ok'), url: z.string() }),
  z.object({ check: z.literal('https_enabled'), url: z.string() }),
  z.object({ check: z.literal('llms_txt_present'), url: z.string() }),
  z.object({ check: z.literal('llms_txt_conformance'), url: z.string(), minLevel: z.string() }),
  z.object({ check: z.literal('jsonld_present'), url: z.string() }),
  z.object({
    check: z.literal('jsonld_has_type'),
    url: z.string(),
    type: z.string(),
    requiredProps: z.array(z.string()).default([]),
  }),
  z.object({
    check: z.literal('meta_robots_lacks'),
    url: z.string(),
    token: z.enum(['noai', 'noimageai', 'noindex']),
  }),
  z.object({ check: z.literal('h1_count'), url: z.string(), eq: z.number().int() }),
  z.object({ check: z.literal('sitemap_valid'), url: z.string() }),
  z.object({
    check: z.literal('alt_text_coverage'),
    url: z.string(),
    minPercent: z.number().min(0).max(100),
  }),
]);

/**
 * How a fix gets confirmed.
 * - assert: one cheap fetch, no credit
 * - rescore: needs a fresh analysis, costs a credit
 * - manual: a person has to look
 */
export const verifySpecSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('assert'), assertions: z.array(assertionSchema).min(1) }),
  z.object({ mode: z.literal('rescore'), metricKey: z.string(), passAt: z.number() }),
  z.object({ mode: z.literal('manual'), guidance: z.string() }),
]);

export const codebaseHintSchema = z.object({
  framework: z.enum([
    'nextjs-app',
    'nextjs-pages',
    'astro',
    'nuxt',
    'wordpress',
    'shopify',
    'static',
    'generic',
  ]),
  hint: z.string(),
  globs: z.array(z.string()).default([]),
});

export const findingScopeSchema = z.object({
  /** page: this URL. template: pages sharing a template. site: the whole origin. */
  level: z.enum(['page', 'template', 'site']),
  urls: z.array(z.string()),
  pageType: z.string().optional(),
  affectedPageCount: z.number().int().min(0),
  confidence: confidenceSchema,
});

export const findingSchema = z.object({
  schemaVersion: z.literal(FINDING_SCHEMA_VERSION),
  /** `${ruleId}~${fingerprint body, first 16 chars}`: stable across scans. */
  id: z.string(),
  ruleId: z.string(),
  fingerprint: z.string(),
  /** Display name shared with the checklist and fix plan, and the help article key. */
  metric: z.string(),
  category: categorySchema,
  severity: severitySchema,
  impactTier: z.enum(['high', 'medium', 'low']).optional(),
  determinism: determinismSchema,
  agentPolicy: agentPolicySchema,
  fixType: fixTypeSchema,
  scope: findingScopeSchema,
  locators: z.array(locatorSchema),
  evidence: z.object({
    measured: z.record(z.union([z.string(), z.number(), z.boolean()])).default({}),
    excerpts: z.array(untrustedTextSchema).default([]),
  }),
  /** Our own words. Never interpolate site-derived text here; use evidence.excerpts. */
  problem: z.string(),
  fix: z.object({
    summary: z.string(),
    steps: z.array(z.string()).default([]),
    codebaseHints: z.array(codebaseHintSchema).default([]),
  }),
  verify: verifySpecSchema,
  state: z
    .object({
      status: findingStatusSchema,
      reason: z.string().optional(),
      lastVerifiedAt: z.string().optional(),
      firstSeenAt: z.string(),
    })
    .optional(),
});

export type Severity = z.infer<typeof severitySchema>;
export type FindingCategory = z.infer<typeof categorySchema>;
export type Determinism = z.infer<typeof determinismSchema>;
export type FixType = z.infer<typeof fixTypeSchema>;
export type AgentPolicy = z.infer<typeof agentPolicySchema>;
export type FindingStatus = z.infer<typeof findingStatusSchema>;
export type Locator = z.infer<typeof locatorSchema>;
export type UntrustedText = z.infer<typeof untrustedTextSchema>;
export type Assertion = z.infer<typeof assertionSchema>;
export type VerifySpec = z.infer<typeof verifySpecSchema>;
export type CodebaseHint = z.infer<typeof codebaseHintSchema>;
export type FindingScope = z.infer<typeof findingScopeSchema>;
export type Finding = z.infer<typeof findingSchema>;
