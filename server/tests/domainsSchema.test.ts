import { describe, it, expect } from 'vitest';
import { getTableName } from 'drizzle-orm';
import {
  domains,
  siteAnalyses,
  siteAnalysisPages,
  insertDomainSchema,
  insertSiteAnalysisSchema,
} from '@shared/schemas/domains';

describe('domains schema', () => {
  it('exports domains table with expected name', () => {
    expect(getTableName(domains)).toBe('domains');
  });

  it('insertDomainSchema rejects empty hostname', () => {
    const result = insertDomainSchema.safeParse({
      userId: '00000000-0000-0000-0000-000000000000',
      hostname: '',
      verificationToken: 'a'.repeat(48),
    });
    expect(result.success).toBe(false);
  });

  it('siteAnalyses table exists', () => {
    expect(getTableName(siteAnalyses)).toBe('site_analyses');
  });

  it('siteAnalysisPages table exists', () => {
    expect(getTableName(siteAnalysisPages)).toBe('site_analysis_pages');
  });

  it('insertSiteAnalysisSchema accepts valid input', () => {
    const r = insertSiteAnalysisSchema.safeParse({
      domainId: '00000000-0000-0000-0000-000000000001',
      userId: '00000000-0000-0000-0000-000000000002',
    });
    expect(r.success).toBe(true);
  });
});

describe('section columns', () => {
  it('exposes sections on site_analyses', () => {
    expect(siteAnalyses.sections).toBeDefined();
    expect(siteAnalyses.sections.name).toBe('sections');
  });

  it('exposes section_id on site_analysis_pages', () => {
    expect(siteAnalysisPages.sectionId).toBeDefined();
    expect(siteAnalysisPages.sectionId.name).toBe('section_id');
  });
});
