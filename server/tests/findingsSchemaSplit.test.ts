import { describe, it, expect } from 'vitest';
import { generateContentItems } from '@shared/fixChecklist';
import { ruleForChecklistItem, ruleForFixPlanAction } from '@shared/findings/rules';
import { projectChecklist } from '../services/findings/project';

const schemaItem = (likelyPageType: string | undefined, detected: string[]) =>
  generateContentItems(
    {
      deterministicData: {
        enhanced_schema_analysis: {
          likelyPageType,
          detectedSchemas: detected.map((type) => ({ type })),
        },
      },
    },
    { breakdown: { 'JSON-LD Schema': 4 } } as any,
  ).find((i) => i.metric === 'Schema Markup')!;

const finding = (likelyPageType: string | undefined, detected: string[]) =>
  projectChecklist([schemaItem(likelyPageType, detected)], { url: 'https://example.com/a' })[0];

describe('Schema Markup findings', () => {
  it('calls a page with no structured data "missing", checked by fetching for JSON-LD', () => {
    for (const type of ['NewsArticle', undefined]) {
      const f = finding(type, []);
      expect(f.ruleId).toBe('content.schema.missing');
      expect(f.verify).toMatchObject({
        mode: 'assert',
        assertions: [{ check: 'jsonld_present' }],
      });
    }
  });

  // webhook.site test page, 2026-10-07: an Article block on a NewsArticle page
  // scored 4/10 and stayed flagged. verify_findings called it fixed because
  // JSON-LD was present, so the next scan would have reported a regression.
  it('calls a page with the wrong or a thin schema "incomplete", checked by re-scoring', () => {
    for (const [type, detected] of [
      ['NewsArticle', ['Article']],
      ['Article', ['Article']],
      [undefined, ['WebPage']],
    ] as const) {
      const f = finding(type, [...detected]);
      expect(f.ruleId).toBe('content.schema.incomplete');
      expect(f.verify.mode).toBe('rescore');
    }
  });

  it('keeps the other checklist metrics on their usual rule', () => {
    expect(ruleForChecklistItem({ metric: 'Filler Words', problem: 'x' })?.id).toBe(
      'content.filler.high',
    );
    expect(ruleForChecklistItem({ metric: 'Quick Win', problem: 'x' })).toBeUndefined();
  });

  it('splits the site-level Schema Markup issue the same way', () => {
    const action = (problem?: string) =>
      ruleForFixPlanAction({ id: 'issue-schema-markup', metric: 'Schema Markup', problem })?.id;
    expect(action(schemaItem('NewsArticle', []).problem)).toBe('content.schema.missing');
    expect(action(schemaItem('NewsArticle', ['Article']).problem)).toBe(
      'content.schema.incomplete',
    );
    expect(action(undefined)).toBe('content.schema.incomplete');
    // The template-gap site check keeps its own rule.
    expect(
      ruleForFixPlanAction({ id: 'check-schema-product-Product', metric: 'Schema Markup' })?.id,
    ).toBe('content.schema.template_gap');
  });
});
