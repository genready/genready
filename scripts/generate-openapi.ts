/**
 * Regenerates openapi.yaml from the Zod-backed registry in
 * server/openapi/generator.ts. Run via `npm run openapi:generate`.
 */
import { writeFileSync } from 'fs';
import { stringify } from 'yaml';
import { generateOpenAPIDocument } from '../server/openapi/generator';

const doc = generateOpenAPIDocument();
writeFileSync('openapi.yaml', stringify(doc));
console.log('openapi.yaml regenerated');
