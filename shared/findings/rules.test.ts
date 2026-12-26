import { describe, it, expect } from 'vitest';
import {
  RULES,
  UNMAPPED_CHECKLIST_METRICS,
  ruleForChecklistMetric,
  ruleForFixPlanAction,
  type Rule,
} from './rules';

/**
 * Every metric string the page checklist can emit, read off
 * shared/fixChecklist.ts. If a metric is added there without a rule here, the
 * finding contract silently drops it, so this list is the guard.
 */
const CHECKLIST_METRICS = [
  'Facts & Details',
  'Filler Words',
  'Links to Sources',
  'Topic Focus',
  'Heading Structure',
  'Tables and Lists',
  'Schema Markup',
  'Freshness',
  'Content Repetition',
  'AI Text',
  'Author Info',
  'Firewall',
  'AI Access Rules',
  'HTTPS',
  'Loading Speed',
  'Site Map',
  'JavaScript Rendering Gap',
  'Extractable Content',
  'Page Size',
  'Meta Tag Restrictions',
  'Paywall',
  'Internal Links',
  'Image Descriptions',
  'AI Usage Preferences',
  'Content Signal Problems',
];

describe('rule registry', () => {
  it('maps every checklist metric to a rule', () => {
    const unmapped = CHECKLIST_METRICS.filter((m) => !ruleForChecklistMetric(m));
    expect(unmapped).toEqual([]);
  });

  it('names the metrics it deliberately does not map', () => {
    // Quick Win and LLM-generated topIssues types have no stable subject yet.
    expect(UNMAPPED_CHECKLIST_METRICS).toContain('Quick Win');
    expect(ruleForChecklistMetric('Quick Win')).toBeUndefined();
    expect(ruleForChecklistMetric('Some LLM Issue Type')).toBeUndefined();
  });

  it('uses stable, namespaced rule ids', () => {
    for (const [id, rule] of Object.entries(RULES)) {
      expect(id).toMatch(/^(content|crawl|discovery|agent_readiness)\.[a-z0-9_]+\.[a-z0-9_]+$/);
      expect(rule.id).toBe(id);
    }
  });

  it('keeps rule ids unique per metric and scope', () => {
    const ids = Object.keys(RULES);
    expect(new Set(ids).size).toBe(ids.length);
  });

  describe('honesty classification', () => {
    const byId = (id: string): Rule => {
      const rule = RULES[id];
      if (!rule) throw new Error(`no rule ${id}`);
      return rule;
    };

    it('lets agents apply deterministic, machine-checkable fixes', () => {
      for (const id of [
        'crawl.robots.ai_blocked',
        'discovery.llms_txt.missing',
        'crawl.meta.restrictive',
      ]) {
        expect(byId(id).determinism).toBe('deterministic');
        expect(byId(id).agentPolicy).toBe('apply');
        expect(byId(id).verifyMode).toBe('assert');
      }
    });

    it('only proposes judgment calls about writing', () => {
      for (const id of ['content.entities.thin', 'content.cohesion.low', 'content.filler.high']) {
        expect(byId(id).determinism).toBe('judgment');
        expect(byId(id).agentPolicy).toBe('propose');
      }
    });

    it('keeps AI Text report-only while its penalty premise is contested', () => {
      expect(byId('content.ai_text.detected').agentPolicy).toBe('report_only');
    });

    it('never lets a judgment rule claim assert-style verification', () => {
      for (const rule of Object.values(RULES)) {
        if (rule.determinism === 'judgment') expect(rule.verifyMode).not.toBe('assert');
      }
    });

    it('gives every rule a fix type an agent can route on', () => {
      for (const rule of Object.values(RULES)) {
        expect(rule.fixType).toBeTruthy();
        expect(rule.category).toBeTruthy();
      }
    });
  });

  describe('fix plan actions', () => {
    it('maps site check actions by their action id', () => {
      expect(ruleForFixPlanAction({ id: 'check-ai-access', metric: 'AI Access Rules' })?.id).toBe(
        'crawl.robots.ai_blocked',
      );
      expect(
        ruleForFixPlanAction({ id: 'check-ai-training-access', metric: 'AI Access Rules' })?.id,
      ).toBe('crawl.robots.training_blocked');
      expect(ruleForFixPlanAction({ id: 'check-llms-txt-missing', metric: 'LLMs.txt' })?.id).toBe(
        'discovery.llms_txt.missing',
      );
      expect(
        ruleForFixPlanAction({ id: 'check-llms-txt-conformance', metric: 'LLMs.txt' })?.id,
      ).toBe('discovery.llms_txt.malformed');
      expect(ruleForFixPlanAction({ id: 'check-llms-txt-coverage', metric: 'LLMs.txt' })?.id).toBe(
        'discovery.llms_txt.thin',
      );
    });

    it('maps schema template gaps and agent standards, which have generated ids', () => {
      expect(
        ruleForFixPlanAction({ id: 'check-schema-product-Product', metric: 'Schema Markup' })?.id,
      ).toBe('content.schema.template_gap');
      expect(ruleForFixPlanAction({ id: 'check-agent-webmcp', metric: 'WebMCP' })?.id).toBe(
        'agent_readiness.standard.missing',
      );
    });

    it('maps the Content-Signal problem action to its own rule', () => {
      expect(
        ruleForFixPlanAction({ id: 'check-ai-usage-problems', metric: 'Content Signal Problems' })
          ?.id,
      ).toBe('agent_readiness.content_signal.invalid');
    });

    it('maps the markdown coverage actions to their own rules', () => {
      expect(
        ruleForFixPlanAction({ id: 'check-markdown-coverage', metric: 'Markdown for agents' })?.id,
      ).toBe('agent_readiness.markdown.partial_coverage');
      expect(
        ruleForFixPlanAction({ id: 'check-markdown-vary', metric: 'Markdown for agents' })?.id,
      ).toBe('agent_readiness.markdown.vary_missing');
      expect(
        ruleForFixPlanAction({
          id: 'check-agent-markdownnegotiation',
          metric: 'Markdown for agents',
        })?.id,
      ).toBe('agent_readiness.standard.missing');
    });

    it('falls back to the metric for aggregated page issues', () => {
      expect(
        ruleForFixPlanAction({ id: 'issue-links-to-sources', metric: 'Links to Sources' })?.id,
      ).toBe('content.citations.thin');
    });
  });
});

/** The problem text a client reads in the portal and the PDF (approved 2026-12-23). */
const PROBLEM_TEXTS: Record<string, string> = {
  'content.entities.thin': 'Few concrete facts and details',
  'content.filler.high': 'Too many filler words',
  'content.cohesion.low': 'Page drifts from its main topic',
  'content.repetition.high': 'Text repeats itself',
  'content.ai_text.detected': 'Text has patterns common in AI writing',
  'content.citations.thin': 'Few links to sources',
  'content.structure.tables_lists': 'Facts not in tables or lists',
  'content.freshness.stale': 'Content not updated recently',
  'content.author.missing': 'No author information',
  'content.headings.structure': 'Unclear heading structure',
  'content.schema.missing': 'No structured data (schema markup)',
  'content.schema.incomplete': 'Structured data is incomplete',
  'content.schema.template_gap': 'Page templates without structured data',
  'crawl.robots.ai_blocked': 'AI crawlers blocked in robots.txt',
  // Not shown to clients: the audit summary leaves this rule out.
  'crawl.robots.training_blocked': 'AI training crawlers blocked in robots.txt',
  'crawl.meta.restrictive': 'Meta tags ask search or AI to stay away',
  'crawl.sitemap.invalid': 'Site map missing or broken',
  'crawl.images.alt_missing': 'Images without descriptions (alt text)',
  'crawl.https.missing': 'Site not served over HTTPS',
  'crawl.firewall.blocks_ai': 'Firewall may turn AI crawlers away',
  'crawl.paywall.detected': 'Content behind a paywall',
  'crawl.js_gap.high': 'Content shows only with JavaScript',
  'crawl.extractable_content.low': 'Text extractors skip most of the text',
  'crawl.speed.slow': 'Pages load slowly',
  'crawl.page_size.large': 'Pages are too large',
  'crawl.internal_links.few': 'Few links to other pages on the site',
  'discovery.llms_txt.missing': 'No llms.txt file',
  'discovery.llms_txt.malformed': 'llms.txt file has format errors',
  'discovery.llms_txt.thin': 'llms.txt lists too few pages',
  'agent_readiness.standard.missing': 'AI agent standards not supported',
  'agent_readiness.markdown.partial_coverage': 'No Markdown version on some pages',
  'agent_readiness.markdown.vary_missing': 'Markdown version can be cached wrongly',
  'agent_readiness.content_signal.missing': 'No AI usage preferences set',
  'agent_readiness.content_signal.invalid': 'AI usage preferences have errors',
};

describe('rule problem texts', () => {
  it('gives every rule its approved problem text, and no rule is left out', () => {
    const actual = Object.fromEntries(Object.values(RULES).map((r) => [r.id, r.problem]));
    expect(actual).toEqual(PROBLEM_TEXTS);
  });

  it('keeps each text short and plain: under 50 characters, no em dash, no full stop', () => {
    for (const r of Object.values(RULES)) {
      expect(r.problem.length, r.id).toBeGreaterThan(0);
      expect(r.problem.length, r.id).toBeLessThan(50);
      expect(r.problem, r.id).not.toMatch(/\u2014/);
      expect(r.problem, r.id).not.toMatch(/\.$/);
    }
  });
});
