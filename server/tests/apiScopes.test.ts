import { describe, it, expect } from 'vitest';
import { API_SCOPES, API_SCOPE_IDS, DEFAULT_SCOPE_IDS, isApiScope } from '@shared/apiScopes';
import { createApiKeyRequestSchema } from '@shared/schemas/api';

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
