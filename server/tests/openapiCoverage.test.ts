import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import { generateOpenAPIDocument } from '../openapi/generator';
import { PLANS } from '@shared/plans';
import { API_ENDPOINTS } from '@/lib/api-endpoint-list';
import { endpointListOf } from '../../scripts/generate-openapi';

/**
 * The public API reference is generated from server/openapi/generator.ts and
 * committed as openapi.yaml. Nothing tied either one to the routers, so seven
 * endpoints (findings, artifacts, domains, fix plans, site analyses) shipped
 * without ever appearing in the spec (launch checklist API-14).
 *
 * These tests read every route off the /api/v1 routers and fail when one is
 * missing from the generated document, when the document lists a route that
 * does not exist, or when the committed openapi.yaml has drifted from the
 * generator. Regenerate with `npm run openapi:generate`.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const V1_ROUTERS = [
  'server/routes/apiV1.ts',
  'server/routes/apiV1Domains.ts',
  'server/routes/apiV1Visibility.ts',
  'server/routes/apiV1AiBots.ts',
  'server/ee/routes/apiV1Clients.ts',
  'server/routes/apiV1Findings.ts',
  'server/routes/apiV1Artifacts.ts',
  'server/routes/apiV1ArtifactMerge.ts',
];
// server/routes/apiV1Wp.ts is left out on purpose: the /api/v1/wp/* routes
// serve only the WordPress plugin and change with it, so they are not part
// of the public API reference (spec 2026-10-16 R16).
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

/** "GET /api/v1/reports/{}" for both `/reports/:id` and `/api/v1/reports/{id}`. */
function key(method: string, routePath: string): string {
  const normalized = routePath.replace(/:[A-Za-z]+/g, '{}').replace(/\{[^}]+\}/g, '{}');
  return `${method.toUpperCase()} ${normalized}`;
}

function routesInCode(): Set<string> {
  const found = new Set<string>();
  for (const file of V1_ROUTERS) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const m of source.matchAll(/router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) {
      found.add(key(m[1], `/api/v1${m[2]}`));
    }
  }
  return found;
}

function routesInSpec(doc: { paths?: Record<string, Record<string, unknown>> }): Set<string> {
  const found = new Set<string>();
  for (const [specPath, ops] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      if (ops[method]) found.add(key(method, specPath));
    }
  }
  return found;
}

describe('OpenAPI document', () => {
  // OpenAPI 3.1 checks `enum` also for null, so a strict client refuses a null that it does not list.
  it('allows null as the reason to wait in the AI visibility results', () => {
    const { schemas } = generateOpenAPIDocument().components!;
    const { waitingFor } = (schemas!.VisibilityResults as { properties: Record<string, unknown> })
      .properties;
    expect(waitingFor).toMatchObject({ enum: expect.arrayContaining(['start', null]) });
  });

  const doc = generateOpenAPIDocument() as {
    servers?: { url: string }[];
    paths?: Record<string, Record<string, unknown>>;
  };

  it('finds the routers it checks', () => {
    // Guards the regex: if it ever stops matching, every other test here
    // would pass vacuously.
    expect(routesInCode().size).toBeGreaterThan(20);
  });

  it('documents every /api/v1 route', () => {
    const inSpec = routesInSpec(doc);
    expect([...routesInCode()].filter((r) => !inSpec.has(r)).sort()).toEqual([]);
  });

  it('documents no route that does not exist', () => {
    const inCode = routesInCode();
    expect([...routesInSpec(doc)].filter((r) => !inCode.has(r)).sort()).toEqual([]);
  });

  it('does not repeat /api/v1 between the server URL and the paths', () => {
    // Paths are resolved against servers[].url. With both carrying /api/v1,
    // every generated client called https://genready.ai/api/v1/api/v1/...
    expect(doc.servers?.map((s) => s.url)).toEqual(['https://genready.ai']);
    for (const specPath of Object.keys(doc.paths ?? {})) {
      expect(specPath.startsWith('/api/v1/'), specPath).toBe(true);
    }
  });

  it('documents the existing markup answer on the JSON-LD merge', () => {
    const schemas = (doc as { components?: { schemas?: Record<string, any> } }).components?.schemas;
    const existing = schemas?.JsonLdMergeResult?.properties?.existing;
    expect(existing).toBeDefined();
    expect(existing.type).toEqual(['object', 'null']);
    expect(existing.properties.types.type).toBe('array');
    expect(existing.properties.missingProps.type).toBe('array');
    expect(schemas?.JsonLdMergeResult?.required).toContain('existing');
  });

  it('keeps the WordPress plugin routes out of the reference', () => {
    expect(Object.keys(doc.paths ?? {}).filter((p) => p.startsWith('/api/v1/wp/'))).toEqual([]);
  });

  // The 402 example quotes the Free allowance. It must follow the plan table.
  it('quotes the Free API allowance in the credits example', () => {
    const text = JSON.stringify(doc);
    expect(text).toContain(`all ${PLANS.free.apiCallsPerMonth} API credits`);
    expect(text).not.toContain('all 25 API credits');
  });

  it('does not name the plan of a self-hosted copy', () => {
    expect(JSON.stringify(doc).toLowerCase()).not.toMatch(/self-?host/);
  });

  it('matches the committed openapi.yaml', () => {
    const committed = YAML.parse(fs.readFileSync(path.join(ROOT, 'openapi.yaml'), 'utf8'));
    expect(committed).toEqual(JSON.parse(JSON.stringify(doc)));
  });

  it('the table on /docs/api lists the endpoints of the spec', () => {
    expect(API_ENDPOINTS).toEqual(endpointListOf(generateOpenAPIDocument()));
    expect(API_ENDPOINTS).toHaveLength(routesInCode().size);
  });
});
