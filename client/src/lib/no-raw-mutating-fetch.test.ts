import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

/**
 * CSRF enforcement is all-or-nothing: apiRequest() attaches X-CSRF-Token to
 * every non-GET request, but a raw `fetch` call bypasses it silently. This
 * test is the CI-enforced version of "did we miss a caller?" for every
 * client/src file - it walks the whole tree looking for a `fetch(` call
 * whose options carry a mutating method, and fails the build if one turns
 * up outside the explicit allowlist below.
 *
 * Each allowlist entry is a *file*, not a line, because line numbers drift;
 * see the comment above ALLOWLIST for why each one is exempt.
 */

const CLIENT_SRC = path.resolve(__dirname, '..');
const MUTATING_METHOD = /method\s*:\s*['"`](POST|PUT|PATCH|DELETE)['"`]/i;
const FETCH_CALL = /\bfetch\s*\(/;

interface RawFetchHit {
  file: string;
  line: number;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Finds every `fetch(...)` call in the file whose argument block contains a
 * mutating `method:`. Scans by paren-depth rather than a single regex so a
 * `method: 'POST'` several lines below the `fetch(` (a common formatting)
 * is still attributed to the right call, and so nested parens in the body
 * (JSON.stringify(...), template literals with ${...}) don't truncate the
 * match early.
 */
function findRawMutatingFetches(source: string): number[] {
  const lines: number[] = [];
  let searchFrom = 0;

  while (true) {
    const rest = source.slice(searchFrom);
    const found = rest.search(FETCH_CALL);
    if (found === -1) break;

    const callStart = searchFrom + found;
    const openParenIndex = source.indexOf('(', callStart);
    let depth = 1;
    let cursor = openParenIndex + 1;
    while (depth > 0 && cursor < source.length) {
      if (source[cursor] === '(') depth++;
      else if (source[cursor] === ')') depth--;
      cursor++;
    }

    const block = source.slice(callStart, cursor);
    if (MUTATING_METHOD.test(block)) {
      lines.push(source.slice(0, callStart).split('\n').length);
    }

    searchFrom = cursor;
  }

  return lines;
}

function scanClientSrc(): RawFetchHit[] {
  const hits: RawFetchHit[] = [];
  for (const absPath of walk(CLIENT_SRC)) {
    const source = fs.readFileSync(absPath, 'utf8');
    const relPath = path.relative(CLIENT_SRC, absPath).split(path.sep).join('/');
    for (const line of findRawMutatingFetches(source)) {
      hits.push({ file: relPath, line });
    }
  }
  return hits;
}

/**
 * Files allowed to make a raw mutating `fetch` instead of going through
 * apiRequest(). Every entry here needs a reason that isn't "it was
 * convenient" - see server/middleware/csrf.ts for the server-side skip list
 * these mirror.
 */
const ALLOWLIST: Record<string, string> = {
  'lib/analytics.ts':
    'Posts to /api/events, the CSRF-exempt fire-and-forget analytics beacon ' +
    '(see CSRF_SKIP_PATHS in server/middleware/csrf.ts). It also sets ' +
    "keepalive: true so the beacon survives a page navigation - apiRequest's " +
    'fetch options do not support that, and a forged analytics event gains ' +
    'an attacker no state anyway.',
  'hooks/use-avatar-upload.ts':
    'Uploads a FormData body (the avatar image). apiRequest() JSON.stringifies ' +
    'its body, so it cannot carry multipart data - this attaches the token via ' +
    'the shared getCsrfToken() helper instead.',
  'hooks/use-branding.ts':
    'Uploads a FormData body (the brand logo). Same FormData/apiRequest ' +
    'incompatibility as use-avatar-upload.ts; uses the shared getCsrfToken() ' +
    'helper.',
  'pages/admin.tsx':
    'The admin logo upload sends a FormData body, which apiRequest() cannot ' +
    'carry (it JSON.stringifies). Uses the shared getCsrfToken() helper.',
  'pages/api-docs.tsx':
    'The matched `fetch(...)` calls live inside template-literal strings ' +
    'passed to <CodeBlock code={...}> - documentation showing developers how ' +
    'to call the external /api/v1 API with their own key. Nothing here is ' +
    'executed by the app; /api/v1/ is CSRF-exempt (API-key auth) regardless.',
  'components/api-playground.tsx':
    'The Playground\'s "Try it" button really does fetch, but straight to ' +
    'https://genready.ai/api/v1/analyze with the visitor-supplied API key as ' +
    'a Bearer token - the external, CSRF-exempt /api/v1/ path, not a ' +
    'same-origin cookie-authenticated request.',
};

describe('no raw mutating fetch outside the CSRF allowlist', () => {
  const hits = scanClientSrc();
  const hitFiles = new Set(hits.map((h) => h.file));

  it('finds every allowlisted file (guards against a stale entry)', () => {
    for (const file of Object.keys(ALLOWLIST)) {
      expect(hitFiles.has(file), `expected a raw mutating fetch in ${file}`).toBe(true);
    }
  });

  it('flags no mutating fetch outside the allowlist', () => {
    const unexpected = hits.filter((h) => !(h.file in ALLOWLIST));
    const description = unexpected.map((h) => `${h.file}:${h.line}`).join(', ');
    expect(unexpected, `Unallowlisted raw mutating fetch(es): ${description}`).toEqual([]);
  });
});
