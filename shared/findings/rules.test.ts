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
