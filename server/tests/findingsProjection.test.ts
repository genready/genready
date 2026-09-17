import { describe, it, expect } from 'vitest';
import { findingSchema } from '@shared/findings/contract';
import { fingerprint, normalizeTarget } from '../services/findings/fingerprint';
import { projectChecklist, projectFixPlan } from '../services/findings/project';
import type { ChecklistItem } from '@shared/fixChecklist';
import type { FixPlanAction } from '../services/fixPlanService';

const PAGE_URL = 'https://example.com/pricing';

const checklist: ChecklistItem[] = [
  {
    severity: 'high',
    category: 'crawlability',
    metric: 'AI Access Rules',
    problem: 'GPTBot, ClaudeBot are blocked in robots.txt.',
    fix: 'Review your robots.txt and consider allowing AI crawlers access.',
  },
  {
    severity: 'medium',
    category: 'content',
    metric: 'Topic Focus',
    problem: 'Your page title is "Pricing", topic coherence score is 6.0/10.',
    fix: 'Ensure all sections directly support your main topic.',
  },
  {
    severity: 'medium',
    category: 'content',
    metric: 'Quick Win',
    problem: '',
    fix: 'Add a comparison table.',
  },
];

describe('normalizeTarget', () => {
  it('ignores differences that do not change the page', () => {
    const base = normalizeTarget('https://Example.com/pricing');
    expect(normalizeTarget('https://example.com/pricing/')).toBe(base);
    expect(normalizeTarget('https://example.com:443/pricing#plans')).toBe(base);
  });

  it('keeps query strings, which can change the page', () => {
    expect(normalizeTarget('https://example.com/p?a=1')).not.toBe(
      normalizeTarget('https://example.com/p'),
    );
  });
});

describe('fingerprint', () => {
  const target = normalizeTarget(PAGE_URL);

  it('is stable across runs for the same rule and target', () => {
    expect(fingerprint('crawl.robots.ai_blocked', target)).toBe(
      fingerprint('crawl.robots.ai_blocked', target),
    );
  });

  it('is versioned so the scheme can change without silent collisions', () => {
    expect(fingerprint('crawl.robots.ai_blocked', target)).toMatch(/^fp1:[0-9a-f]{64}$/);
  });

  it('differs by rule, by target and by discriminator', () => {
    const a = fingerprint('crawl.robots.ai_blocked', target);
    expect(fingerprint('crawl.https.missing', target)).not.toBe(a);
    expect(
      fingerprint('crawl.robots.ai_blocked', normalizeTarget('https://example.com/other')),
    ).not.toBe(a);
    expect(fingerprint('crawl.robots.ai_blocked', target, 'product')).not.toBe(a);
  });

  it('takes only rule, target and discriminator, never measured values', () => {
    expect(fingerprint.length).toBe(3);
  });
});

describe('projectChecklist', () => {
  const findings = projectChecklist(checklist, { url: PAGE_URL, scope: 'full' });

  it('produces a schema-valid finding per mapped item', () => {
    expect(findings).toHaveLength(2);
    for (const finding of findings) {
      expect(() => findingSchema.parse(finding)).not.toThrow();
    }
  });

  it('carries the rule id, a stable id and page scope', () => {
    const robots = findings.find((f) => f.ruleId === 'crawl.robots.ai_blocked')!;

    expect(robots.id).toBe(`crawl.robots.ai_blocked~${robots.fingerprint.slice(4, 20)}`);
    expect(robots.scope).toMatchObject({ level: 'page', urls: [PAGE_URL], affectedPageCount: 1 });
    expect(robots.severity).toBe('high');
    expect(robots.metric).toBe('AI Access Rules');
  });

  it('keeps page-derived text out of problem and in evidence', () => {
    const cohesion = findings.find((f) => f.ruleId === 'content.cohesion.low')!;

    expect(cohesion.problem).not.toContain('Pricing');
    expect(cohesion.evidence.excerpts.some((e) => e.text.includes('Pricing'))).toBe(true);
    expect(cohesion.evidence.excerpts[0].source).toBe('page');
  });

  it('gives deterministic rules an assert verify spec aimed at the page', () => {
    const robots = findings.find((f) => f.ruleId === 'crawl.robots.ai_blocked')!;

    expect(robots.verify.mode).toBe('assert');
    if (robots.verify.mode === 'assert') {
      expect(robots.verify.assertions.length).toBeGreaterThan(0);
    }
  });

  it('marks judgment rules as propose-only with no assert spec', () => {
    const cohesion = findings.find((f) => f.ruleId === 'content.cohesion.low')!;

    expect(cohesion.agentPolicy).toBe('propose');
    expect(cohesion.verify.mode).not.toBe('assert');
  });

  it('drops unmapped metrics rather than inventing rule ids', () => {
    expect(findings.map((f) => f.metric)).not.toContain('Quick Win');
  });

  it('is stable across two scans of the same page', () => {
    const again = projectChecklist(checklist, { url: PAGE_URL, scope: 'full' });
    expect(again.map((f) => f.id)).toEqual(findings.map((f) => f.id));
  });
});

describe('projectFixPlan', () => {
  const actions: FixPlanAction[] = [
    {
      id: 'check-ai-access',
      source: 'site_check',
      title: 'Unblock AI crawlers in robots.txt (120 pages)',
      metric: 'AI Access Rules',
      severity: 'critical',
      impactTier: 'high',
      category: 'crawlability',
      affectedPageCount: 120,
      confidence: 'exact',
      problem: 'robots.txt blocks GPTBot from parts of the site.',
      fix: 'Remove or narrow the Disallow rules for AI crawlers.',
      verifyUrls: [],
    },
    {
      id: 'check-schema-product-Product',
      source: 'site_check',
      title: 'Add Product schema to product pages (42 pages)',
      metric: 'Schema Markup',
      severity: 'medium',
      impactTier: 'medium',
      category: 'content',
      affectedPageCount: 42,
      confidence: 'exact',
      problem: '8 product pages declare Product schema but 42 do not.',
      fix: 'Add Product JSON-LD to the product template.',
      verifyUrls: ['https://example.com/p/1', 'https://example.com/p/2'],
    },
  ];

  const findings = projectFixPlan(actions, { origin: 'https://example.com' });

  it('produces schema-valid findings', () => {
    expect(findings).toHaveLength(2);
    for (const finding of findings) expect(() => findingSchema.parse(finding)).not.toThrow();
  });

  it('scopes a site check to the site and a template gap to the template', () => {
    const robots = findings.find((f) => f.ruleId === 'crawl.robots.ai_blocked')!;
    const schema = findings.find((f) => f.ruleId === 'content.schema.template_gap')!;

    expect(robots.scope.level).toBe('site');
    expect(robots.scope.affectedPageCount).toBe(120);
    expect(schema.scope.level).toBe('template');
    expect(schema.scope.urls).toEqual(['https://example.com/p/1', 'https://example.com/p/2']);
  });

  it('keeps one template gap distinct from another on the same rule', () => {
    const other = projectFixPlan(
      [{ ...actions[1], id: 'check-schema-article-Article', title: 'Add Article schema' }],
      { origin: 'https://example.com' },
    );

    expect(other[0].ruleId).toBe('content.schema.template_gap');
    expect(other[0].fingerprint).not.toBe(
      findings.find((f) => f.ruleId === 'content.schema.template_gap')!.fingerprint,
    );
  });

  it('gives a site-scoped robots finding the same rule id as its page-scoped twin', () => {
    const page = projectChecklist(checklist, { url: PAGE_URL, scope: 'full' });
    const pageRobots = page.find((f) => f.ruleId === 'crawl.robots.ai_blocked')!;
    const siteRobots = findings.find((f) => f.ruleId === 'crawl.robots.ai_blocked')!;

    expect(siteRobots.ruleId).toBe(pageRobots.ruleId);
    expect(siteRobots.fingerprint).not.toBe(pageRobots.fingerprint); // different scope, different finding
  });
});
