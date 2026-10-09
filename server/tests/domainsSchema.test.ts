import { describe, it, expect } from 'vitest';
import { getTableName, getTableColumns } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { oauthAuthorizationCodes, oauthTokens } from '@shared/schemas/oauth';
import { apiKeys } from '@shared/schemas/api';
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

describe('WordPress plugin columns', () => {
  it('binds codes, tokens and keys to one domain', () => {
    for (const table of [oauthAuthorizationCodes, oauthTokens, apiKeys]) {
      const col = getTableColumns(table).domainId;
      expect(col.name).toBe('domain_id');
      expect(col.notNull).toBe(false);
    }
  });

  it('cascades a deleted domain to codes, tokens and keys', () => {
    for (const table of [oauthAuthorizationCodes, oauthTokens, apiKeys]) {
      const fk = getTableConfig(table).foreignKeys.find((f) =>
        f.reference().columns.some((c) => c.name === 'domain_id'),
      );
      expect(fk, getTableName(table)).toBeDefined();
      expect(getTableName(fk!.reference().foreignTable)).toBe('domains');
      expect(fk!.onDelete).toBe('cascade');
    }
  });

  it('records how a domain was connected', () => {
    const cols = getTableColumns(domains);
    expect(cols.connectedVia.name).toBe('connected_via');
    expect(cols.pluginVersion.name).toBe('plugin_version');
    expect(cols.lastSeenAt.name).toBe('last_seen_at');
  });
});
