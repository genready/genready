/**
 * Generated files an agent can commit.
 *
 *   GET /api/v1/artifacts/:kind?reportId= | ?domainId=
 *   kinds: robots_txt, llms_txt, jsonld
 *
 * The generators refuse to invent facts (see services/findings/artifacts.ts);
 * this route's job is to gather only what we actually measured and hand it
 * over. Anything unmeasured reaches the caller as a TODO, not a guess.
 *
 * Mounted on the /api/v1 router, so it inherits API key auth, the rate limiter
 * and usage logging by placement.
 */
import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireScope, type ApiKeyAuthenticatedRequest } from '../middleware/apiKeyAuth';
import { apiResponse, apiError } from '../utils/apiResponse';
import { storage } from '../storage';
import { getDomain } from '../services/domainService';
import { findLatestCompleteRun, loadRunPages } from '../services/siteFixPlanLoader';
import { defaultFetcher } from '../services/findings/verifyService';
import {
  generateJsonLd,
  generateLlmsTxt,
  generateRobotsTxt,
  type GeneratedArtifact,
  type LlmsTxtSectionInput,
} from '../services/findings/artifacts';
import { resolveEffectivePlan } from '../services/usageService';
import { getEntitlements } from '@shared/plans';
import { getClientIp } from '../middleware/securityMiddleware';

const router = Router();

const REPORT_READ = 'report:read';
/** The entitlement this was always named for: generated llms.txt / robots.txt / JSON-LD. */
const ARTIFACT_FEATURE = 'report.fixArtifacts' as const;

const ARTIFACT_KINDS = ['robots_txt', 'llms_txt', 'jsonld'] as const;
type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

const querySchema = z
  .object({
    reportId: z.string().uuid().optional(),
    domainId: z.string().uuid().optional(),
  })
  .refine((q) => [q.reportId, q.domainId].filter(Boolean).length === 1, {
    message: 'Pass exactly one of reportId or domainId',
  });

/** Required properties per schema.org type, so a generated block is useful rather than bare. */
const REQUIRED_PROPS: Record<string, string[]> = {
  Article: ['headline', 'author', 'datePublished', 'dateModified'],
  BlogPosting: ['headline', 'author', 'datePublished', 'dateModified'],
  Product: ['name', 'description', 'offers'],
  FAQPage: ['mainEntity'],
  Organization: ['name', 'logo'],
  WebPage: ['name', 'description'],
};

function firstH1(report: any): string | undefined {
  const headings = report?.deterministicData?.structural_signals?.heading_details;
  if (!Array.isArray(headings)) return undefined;
  const h1 = headings.find((h: any) => h?.level === 1 && typeof h.text === 'string');
  return h1?.text?.trim() || undefined;
}

function isoDate(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** A readable name for a page we have no measured title for. */
function nameFromUrl(url: string): string {
  try {
    const path = new URL(url).pathname.replace(/\/$/, '');
    const last = path.split('/').filter(Boolean).pop();
    if (!last) return 'Home';
    return last.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
  } catch {
    return url;
  }
}

async function robotsArtifact(origin: string): Promise<GeneratedArtifact> {
  let current: string | null = null;
  try {
    const fetched = await defaultFetcher(`${origin}/robots.txt`);
    current = fetched.status >= 200 && fetched.status < 300 ? fetched.body : null;
  } catch {
    // Treated as "no robots.txt": the generator writes a fresh one, and the
    // caller can see from the notes that we could not read an existing file.
    current = null;
  }
  return generateRobotsTxt({ current, sitemapUrl: `${origin}/sitemap.xml` });
}

function jsonLdArtifact(report: any): GeneratedArtifact {
  const type = report?.deterministicData?.enhanced_schema_analysis?.likelyPageType || 'WebPage';
  return generateJsonLd({
    type,
    url: report.url,
    fields: {
      headline: firstH1(report),
      name: firstH1(report),
      author: report.contentAuthor || undefined,
      datePublished: isoDate(report.contentPublishedDate),
      dateModified: isoDate(report.contentLastUpdatedDate),
    },
    requiredProps: REQUIRED_PROPS[type] ?? REQUIRED_PROPS.WebPage,
  });
}

function llmsSectionsFromPages(
  pages: { url: string; pageType: string; title: string | null }[],
): LlmsTxtSectionInput[] {
  const byType = new Map<string, LlmsTxtSectionInput>();
  for (const page of pages) {
    const title = page.pageType || 'Pages';
    const section = byType.get(title) ?? { title, links: [] };
    section.links.push({
      name: page.title?.trim() || nameFromUrl(page.url),
      url: page.url,
      notes: null,
    });
    byType.set(title, section);
  }
  return Array.from(byType.values());
}

router.get(
  '/artifacts/:kind',
  requireScope(REPORT_READ),
  async (req: ApiKeyAuthenticatedRequest, res: Response) => {
    const kind = req.params.kind as ArtifactKind;
    if (!ARTIFACT_KINDS.includes(kind)) {
      return apiError(
        res,
        400,
        'INVALID_KIND',
        `Unknown artifact kind. Try one of: ${ARTIFACT_KINDS.join(', ')}`,
      );
    }

    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      return apiError(
        res,
        400,
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid query',
      );
    }

    try {
      const plan = resolveEffectivePlan((req.user as any)?.plan, req.user!.role, getClientIp(req));
      if (!getEntitlements(plan).has(ARTIFACT_FEATURE)) {
        return apiError(
          res,
          402,
          'UPGRADE_REQUIRED',
          'Generated files are included with Pro and Agency. Upgrade at https://genready.ai/pricing.',
        );
      }

      const { reportId, domainId } = parsed.data;
      let artifact: GeneratedArtifact;

      if (reportId) {
        const report = await storage.getAnalysisReport(reportId, {
          userId: req.user!.id,
          role: req.user!.role,
        });
        if (!report || report.userId !== req.user!.id) {
          return apiError(res, 404, 'NOT_FOUND', 'Report not found');
        }

        const origin = originOf(report.url);
        if (!origin) return apiError(res, 400, 'INVALID_URL', 'That report has no usable URL');

        if (kind === 'robots_txt') artifact = await robotsArtifact(origin);
        else if (kind === 'jsonld') artifact = jsonLdArtifact(report);
        else {
          // One page is not a site map. Say so rather than shipping a stub.
          artifact = generateLlmsTxt({
            siteName: new URL(origin).hostname,
            summary: null,
            sections: [],
          });
          artifact.notes.unshift(
            'This was generated from a single page. Run a site analysis and ask again with domainId to list your real pages.',
          );
        }
      } else {
        const domain = await getDomain(domainId!);
        if (!domain || domain.userId !== req.user!.id) {
          return apiError(res, 404, 'NOT_FOUND', 'Domain not found');
        }
        const origin = `https://${domain.hostname}`;

        if (kind === 'robots_txt') {
          artifact = await robotsArtifact(origin);
        } else if (kind === 'jsonld') {
          return apiError(
            res,
            400,
            'INVALID_KIND',
            'JSON-LD is generated per page. Pass reportId instead.',
          );
        } else {
          const run = await findLatestCompleteRun(domain.id);
          const pages = run ? await loadRunPages(run.id) : [];
          artifact = generateLlmsTxt({
            siteName: domain.hostname,
            summary: null,
            sections: llmsSectionsFromPages(pages),
          });
        }
      }

      return apiResponse(res, 200, artifact);
    } catch (error: any) {
      console.error('API v1 artifact error:', error?.message || error);
      return apiError(res, 500, 'INTERNAL_ERROR', 'Failed to generate the artifact');
    }
  },
);

export default router;
