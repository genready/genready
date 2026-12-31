import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { API_SCOPES, API_SCOPE_IDS, DEFAULT_SCOPE_IDS, isApiScope } from '@shared/apiScopes';
import { createApiKeyRequestSchema } from '@shared/schemas/api';
import {
  ALL_OAUTH_SCOPES,
  DEFAULT_OAUTH_SCOPES,
  SCOPE_CONSENT_TEXT,
  resolveRequestedScopes,
} from '@shared/oauthScopes';

/**
 * Scopes are the only thing standing between an API key and site-wide data,
 * and the rule that matters is negative: `domain:read` must never be handed
 * out by default. A widened default set would silently upgrade every key that
 * already exists, which is exactly the failure this file exists to catch.
 */

describe('API scopes', () => {
  it('grants the four report-level scopes by default', () => {
    expect(DEFAULT_SCOPE_IDS).toEqual(['analyze', 'report:read', 'report:list', 'usage:read']);
  });

  it('does not grant domain:read by default', () => {
    expect(API_SCOPE_IDS).toContain('domain:read');
    expect(DEFAULT_SCOPE_IDS).not.toContain('domain:read');
  });

  it('describes every scope for the key-creation UI', () => {
    for (const scope of API_SCOPES) {
      expect(scope.label.length, `${scope.id} has no label`).toBeGreaterThan(0);
      expect(scope.description.length, `${scope.id} has no description`).toBeGreaterThan(0);
    }
  });

  it('recognises only known scopes', () => {
    expect(isApiScope('domain:read')).toBe(true);
    expect(isApiScope('domain:write')).toBe(true);
    expect(isApiScope('domain:delete')).toBe(false);
  });

  it('does not grant domain:write by default', () => {
    expect(DEFAULT_SCOPE_IDS).not.toContain('domain:write');
  });
});

describe('content:write', () => {
  it('is a real scope, off for new API keys', () => {
    const scope = API_SCOPES.find((s) => s.id === 'content:write');
    expect(scope).toMatchObject({
      label: 'Make content plans',
      description:
        'Make plans from the AI visibility list of a site and mark them done or dismissed. Each plan uses one of the 4 plans of the site this month. Off unless you ask for it.',
      default: false,
    });
    expect(DEFAULT_SCOPE_IDS).not.toContain('content:write');
  });

  it('is only for API keys: no MCP tool makes content plans', () => {
    expect(DEFAULT_OAUTH_SCOPES).not.toContain('content:write');
    expect(ALL_OAUTH_SCOPES).not.toContain('content:write');
    expect(resolveRequestedScopes('analyze content:write')).toEqual(['analyze']);
  });

  it('keeps its consent text, for connections from before 2027', () => {
    expect(SCOPE_CONSENT_TEXT['content:write']).toBe(
      'Make content plans for your sites and mark them done. Each plan uses one of your monthly plans.',
    );
    for (const id of ALL_OAUTH_SCOPES) {
      expect(SCOPE_CONSENT_TEXT[id], `${id} has no consent text`).toBeTruthy();
    }
  });
});

describe('createApiKeyRequestSchema', () => {
  it('accepts an explicit domain:read opt-in', () => {
    const parsed = createApiKeyRequestSchema.parse({ name: 'agent', scopes: ['domain:read'] });
    expect(parsed.scopes).toEqual(['domain:read']);
  });

  it('rejects a scope that does not exist', () => {
    // Typos must fail loudly at creation. Stored unchecked, a key with
    // 'domain:reed' would authenticate fine and then 403 on every call.
    const result = createApiKeyRequestSchema.safeParse({ name: 'agent', scopes: ['domain:reed'] });
    expect(result.success).toBe(false);
  });

  it('still accepts a request that names no scopes', () => {
    const parsed = createApiKeyRequestSchema.parse({ name: 'agent' });
    expect(parsed.scopes).toBeUndefined();
  });
});

describe('the MCP texts that quote a scope label', () => {
  const files = [
    'client/src/components/mcp-tool-reference.tsx',
    'server/mcp/tools.ts',
    'server/mcp/selfHostTools.ts',
    'mcp-server/src/toolList.ts',
  ];

  // "the Start site scans (site:analyze) scope": the words before the id are the label.
  it.each(files)('%s names each scope as the key page does', (file) => {
    const text = readFileSync(join(__dirname, '../..', file), 'utf8');
    const quoted = [...text.matchAll(/([^.;'"`]+) \((\w+:\w+)\)/g)];
    expect(quoted.length).toBeGreaterThan(0);
    for (const [, before, id] of quoted) {
      const label = API_SCOPES.find((scope) => scope.id === id)?.label;
      expect(before.endsWith(` ${label}`), `${before} (${id})`).toBe(true);
    }
  });
});
